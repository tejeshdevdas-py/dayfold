'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const edge = import('../supabase/functions/dayfold-billing/billing.mjs');
const id = '7ceab0fe-1c14-4a2d-a5a2-0fc0a4ca4d72';
const now = () => Math.floor(Date.now() / 1000);
const project = 'https://dayfoldexample123456.supabase.co';
const origin = 'https://dayfold.example.test';
const endpoint = project + '/functions/v1/dayfold-billing';

function fixture() {
  const env = {
    SUPABASE_URL: project,
    SUPABASE_ANON_KEY: 'mock-public',
    SUPABASE_SERVICE_ROLE_KEY: 'mock-private',
    DAYFOLD_SITE_URL: origin + '/dayfold/',
    DAYFOLD_STRIPE_KEY: 'sk_test_local',
    DAYFOLD_STRIPE_WEBHOOK_SECRET: 'whsec_example',
    DAYFOLD_STRIPE_PRICE: 'price_Monthly',
    DAYFOLD_CHECKOUT_MODE: 'test',
  };
  const price = {
    id: env.DAYFOLD_STRIPE_PRICE,
    active: true,
    livemode: false,
    billing_scheme: 'per_unit',
    currency: 'usd',
    unit_amount: 499,
    recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' },
  };
  const account = { customer: null, seed: 'seed', revision: 0, trialUsed: false, premium: false };
  const sub = {
    id: 'sub_Dayfold',
    livemode: false,
    customer: 'cus_Saved',
    status: 'trialing',
    trial_end: now() + 1209600,
    items: { data: [{ price, quantity: 1, current_period_end: now() + 2592000 }] },
    latest_invoice: { status: 'paid' },
  };
  const f = {
    env,
    account,
    price,
    sub,
    plans: [],
    sessions: [],
    calls: [],
    states: [],
    user: { id, email_confirmed_at: '2026-01-01', is_anonymous: false },
  };
  async function send(url, opts) {
    const { origin, pathname, searchParams } = new URL(url);
    const stripe = origin === 'https://api.stripe.com';
    const data = !opts.body ? {} : stripe ? Object.fromEntries(opts.body) : JSON.parse(opts.body);
    f.calls.push({ origin, pathname, data, headers: opts.headers, method: opts.method, searchParams });
    const reply = (v, status = 200) => Response.json(v, { status });
    if (origin === project) {
      if (pathname === '/auth/v1/user') {
        return opts.headers.authorization === 'Bearer verified' && opts.headers.apikey === 'mock-public'
          ? reply(f.user)
          : reply({}, 401);
      }
      if (opts.headers.apikey !== 'mock-private') return reply({}, 403);
      if (pathname.endsWith('billing_account')) {
        if (data.lookup_customer) return reply(data.lookup_customer === account.customer ? account : null);
        if (data.user_key !== id) return reply({}, 403);
        if (data.link_customer) account.customer = data.link_customer;
        return reply(account);
      }
      if (pathname.endsWith('billing_subscription')) {
        assert.ok(Object.hasOwn(data, 'subscription_key'));
        f.states.push(data);
        if (f.contended) {
          f.contended = false;
          account.revision++;
          sub.status = 'canceled';
          return reply(false);
        }
        if (account.revision !== data.expected_revision) return reply(false);
        account.revision++;
        account.trialUsed ||= data.used_trial;
        return reply(true);
      }
    }
    if (!stripe || opts.headers.authorization !== 'Bearer ' + env.DAYFOLD_STRIPE_KEY) return reply({}, 401);
    if (pathname === '/v1/prices/price_Monthly') return reply(price);
    if (pathname === '/v1/customers') return reply({ id: 'cus_Saved', livemode: false });
    if (pathname === '/v1/subscriptions') return reply({ data: f.plans, has_more: false });
    if (pathname === '/v1/checkout/sessions' && opts.method === 'GET') return reply({ data: f.sessions });
    if (pathname === '/v1/checkout/sessions') return reply({ url: 'https://checkout.stripe.com/c/pay/mock' });
    if (pathname === '/v1/billing_portal/sessions')
      return reply({ url: 'https://billing.stripe.com/p/session/mock' });
    throw new Error('Unmocked request');
  }
  const request = async (payload, headers) =>
    (await edge).run(
      new Request(endpoint, { method: 'POST', headers, body: payload }),
      (key) => env[key],
      send,
    );
  f.click = (action, data = {}, headers = {}) =>
    request(JSON.stringify({
      action, ...(action === 'checkout' ? { expectedTrial: true } : {}), ...data,
    }), { origin, authorization: 'Bearer verified', ...headers });
  f.event = ({
    customer = 'cus_Saved',
    timestamp = now(),
    live = false,
    tamper = false,
    type = 'customer.subscription.updated',
  } = {}) => {
    const raw = JSON.stringify({ type, livemode: live, data: { object: { customer, status: 'active' } } });
    const sig = createHmac('sha256', env.DAYFOLD_STRIPE_WEBHOOK_SECRET)
      .update(timestamp + '.' + raw)
      .digest('hex');
    return request(tamper ? raw + ' ' : raw, {
      'stripe-signature': 't=' + timestamp + ',v1=' + 'a'.repeat(64) + ',v1=' + sig,
    });
  };
  return f;
}

test('billing requires a verified session and configured provider, and refuses forged actions', async () => {
  const f = fixture();
  assert.equal((await f.click('checkout', {}, { origin: 'https://outside.test' })).status, 403);
  assert.equal((await f.click('checkout', {}, { authorization: 'Bearer invalid' })).status, 401);
  f.user.is_anonymous = true;
  assert.equal((await f.click('portal')).status, 401);
  f.user.is_anonymous = false;
  assert.equal((await f.click('grant')).status, 400);
  delete f.env.DAYFOLD_STRIPE_WEBHOOK_SECRET;
  assert.deepEqual(await (await f.click('status')).json(), { enabled: false });
  assert.equal((await f.click('checkout')).status, 503);
  assert.ok(f.calls.every((c) => c.pathname === '/auth/v1/user'));
});

test('unconfigured status and refresh require no remote operations', async () => {
  for (const name of ['DAYFOLD_STRIPE_KEY', 'DAYFOLD_STRIPE_PRICE', 'DAYFOLD_STRIPE_WEBHOOK_SECRET']) {
    const f = fixture();
    delete f.env[name];
    for (const action of ['status', 'refresh']) {
      const response = await f.click(action);
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { enabled: false });
    }
    assert.deepEqual(f.calls, []);
  }
});

test('checkout is disabled by default and requires the exact Stripe key mode', async () => {
  for (const [mode, key] of [
    ['test', 'sk_test_local'],
    ['live', 'rk_live_example'],
  ]) {
    const f = fixture();
    f.env.DAYFOLD_STRIPE_KEY = key;
    f.price.livemode = mode === 'live';
    f.account.customer = 'cus_Saved';
    for (const flag of [undefined, '', 'true', 'LIVE', mode === 'live' ? 'test' : 'live']) {
      f.env.DAYFOLD_CHECKOUT_MODE = flag;
      assert.deepEqual(await (await f.click('status')).json(), { enabled: false, portal: true });
      assert.equal((await f.click('checkout', { mode, enabled: true })).status, 503);
    }
    assert.ok(!f.calls.some((c) => c.origin === 'https://api.stripe.com'));
    assert.equal((await f.click('portal')).status, 200);
    assert.equal((await f.event({ live: f.price.livemode })).status, 200);
    assert.equal(f.states.length, 1, 'disabling new checkout must not suppress webhooks');
    f.env.DAYFOLD_CHECKOUT_MODE = mode;
    assert.deepEqual(await (await f.click('status')).json(), { enabled: true, portal: true });
    assert.equal((await f.click('checkout')).status, 200);
  }
});

test('refresh verifies the session and leaves an unlinked account alone', async () => {
  const f = fixture();
  const injection = { customer: 'cus_Other', user_key: 'other', lookup_customer: 'cus_Other' };
  assert.equal((await f.click('refresh', injection, { authorization: 'Bearer invalid' })).status, 401);
  assert.deepEqual(await (await f.click('refresh', injection)).json(), {
    enabled: true,
    portal: false,
    refreshed: false,
  });
  assert.deepEqual(
    f.calls.map((c) => c.pathname),
    ['/auth/v1/user', '/auth/v1/user', '/rest/v1/rpc/dayfold_billing_account'],
  );
  assert.deepEqual(f.calls.at(-1).data, { user_key: id });
  assert.deepEqual(f.states, []);
});

test('refresh recovers a missed webhook using only the signed-in customer and read-only Stripe calls', async () => {
  const f = fixture();
  delete f.env.DAYFOLD_CHECKOUT_MODE;
  f.account.customer = 'cus_Saved';
  f.plans = [f.sub];
  const result = await f.click('refresh', { customer: 'cus_Other', user_key: 'other', new_state: 'active' });
  assert.deepEqual(await result.json(), { enabled: false, portal: true, refreshed: true });
  assert.equal(f.states[0].new_state, 'trialing');
  assert.equal(f.states[0].customer_key, 'cus_Saved');
  f.contended = true;
  assert.equal((await f.click('refresh')).status, 200);
  assert.equal(f.states.at(-1).new_state, 'canceled');
  const remote = f.calls.filter((c) => c.origin === 'https://api.stripe.com');
  assert.equal(remote.length, 3);
  for (const request of remote) {
    assert.equal(request.method, 'GET');
    assert.equal(request.pathname, '/v1/subscriptions');
    assert.equal(request.searchParams.get('customer'), 'cus_Saved');
  }
});

test('checkout binds a server-created customer and a single 14-day trial, then opens their portal', async () => {
  const f = fixture();
  const injected = {
    customer: 'cus_Stranger',
    user_key: 'other',
    trial_days: 365,
    price: 'price_Other',
    site: 'https://outside.test',
  };
  const first = await f.click('checkout', injected);
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('access-control-allow-origin'), origin);
  const checkout = f.calls.at(-1);
  assert.equal(checkout.headers['Idempotency-Key'], 'dayfold-checkout-seed-first');
  assert.equal(checkout.data['subscription_data[trial_period_days]'], '14');
  assert.equal(checkout.data['metadata[dayfold_trial_days]'], '14');
  assert.equal(checkout.data['metadata[dayfold_price]'], f.price.id);
  assert.equal(checkout.data['line_items[0][price]'], f.price.id);
  assert.equal(checkout.data.success_url, f.env.DAYFOLD_SITE_URL);
  assert.equal(checkout.data.customer, 'cus_Saved');
  assert.ok(!JSON.stringify(checkout).includes(id));
  assert.deepEqual(f.states, [], 'Checkout cannot grant Premium');
  f.sessions = [
    {
      status: 'open',
      client_reference_id: 'seed',
      mode: 'subscription',
      customer: 'cus_Saved',
      livemode: false,
      metadata: { dayfold_trial_days: '14', dayfold_price: f.price.id },
      url: 'https://checkout.stripe.com/continue',
    },
  ];
  assert.deepEqual(await (await f.click('checkout')).json(), { url: f.sessions[0].url });
  f.sessions = [];
  f.plans = [f.sub];
  assert.equal((await f.click('checkout')).status, 409);
  f.sub.status = 'canceled';
  assert.equal((await f.click('checkout', { expectedTrial: false })).status, 200);
  assert.equal(f.calls.at(-1).data['subscription_data[trial_period_days]'], undefined);
  assert.equal(f.calls.at(-1).data['metadata[dayfold_trial_days]'], '0');
  assert.equal((await f.click('portal', injected)).status, 200);
  assert.deepEqual(f.calls.at(-1).data, { customer: 'cus_Saved', return_url: f.env.DAYFOLD_SITE_URL });
});

test('only Dayfold subscriptions consume the trial, including during reconciliation', async () => {
  const f = fixture();
  f.account.customer = 'cus_Saved';
  f.plans = [
    { ...f.sub, items: { data: [{ price: { ...f.price, id: 'price_Elsewhere' }, quantity: 1 }] } },
    { ...f.sub, status: 'incomplete_expired' },
  ];
  assert.equal((await f.event()).status, 200);
  assert.equal(f.states[0].used_trial, false);
  assert.equal((await f.click('checkout')).status, 200);
  assert.equal(f.calls.at(-1).data['subscription_data[trial_period_days]'], '14');
});

test('a checkout price cannot impose its own trial period', async () => {
  const f = fixture();
  f.price.recurring.trial_period_days = 365;
  assert.deepEqual(await (await f.click('status')).json(), { enabled: false, portal: true });
  assert.equal((await f.click('checkout')).status, 503);
  assert.ok(!f.calls.some((c) => c.pathname === '/v1/customers'));
  f.price.recurring.trial_period_days = null;
  assert.equal((await f.click('checkout')).status, 200);
});

test('an explicit expectation can only veto an offer, never grant or remove a trial', async () => {
  const f = fixture();
  for (const expectedTrial of [undefined, 'true', 1, null]) {
    assert.equal((await f.click('checkout', { expectedTrial })).status, 400);
  }
  assert.equal((await f.click('checkout', { expectedTrial: false })).status, 409);
  assert.ok(!f.calls.some((c) => c.pathname === '/v1/customers'));
  f.account.customer = 'cus_Saved';
  f.account.trialUsed = true;
  assert.equal((await f.click('checkout', { expectedTrial: true })).status, 409);
  assert.ok(!f.calls.some((c) => c.pathname === '/v1/checkout/sessions' && c.method === 'POST'));
});

test('a missed cancellation updates membership and requires reviewing paid terms before checkout', async () => {
  const f = fixture();
  f.account.customer = 'cus_Saved';
  f.plans = [{ ...f.sub, status: 'canceled' }];
  const changed = await f.click('checkout');
  assert.equal(changed.status, 409);
  assert.equal((await changed.json()).url, undefined);
  assert.equal(f.states.at(-1).new_state, 'canceled');
  assert.equal(f.account.trialUsed, true);
  assert.ok(!f.calls.some((c) => c.pathname === '/v1/checkout/sessions' && c.method === 'POST'));
  const retry = await f.click('checkout', { expectedTrial: false });
  assert.equal(retry.status, 200);
  assert.equal(f.calls.at(-1).data['subscription_data[trial_period_days]'], undefined);
});

test('resume requires a verified session binding and the same price and trial as reviewed', async () => {
  for (const expectedTrial of [true, false]) {
    const f = fixture();
    f.account.customer = 'cus_Saved';
    f.account.trialUsed = !expectedTrial;
    const metadata = { dayfold_trial_days: expectedTrial ? '14' : '0', dayfold_price: f.price.id };
    const session = {
      status: 'open', mode: 'subscription', client_reference_id: 'seed',
      customer: 'cus_Saved', livemode: false, metadata, url: 'https://checkout.stripe.com/continue',
    };
    for (const difference of [
      { metadata: null },
      { metadata: { ...metadata, dayfold_trial_days: expectedTrial ? '0' : '14' } },
      { metadata: { ...metadata, dayfold_price: 'price_Old' } },
      { customer: 'cus_Different' },
      { client_reference_id: 'someone-else' },
      { livemode: true },
      { mode: 'payment' },
    ]) {
      f.sessions = [{ ...session, ...difference }];
      const response = await f.click('checkout', { expectedTrial });
      assert.equal(response.status, 422);
      assert.equal((await response.json()).url, undefined);
    }
    f.sessions = [session];
    assert.equal((await (await f.click('checkout', { expectedTrial })).json()).url, session.url);
    assert.ok(!f.calls.some((c) => c.pathname === '/v1/checkout/sessions' && c.method === 'POST'));
  }
});

test('an incorrect price, interval, quantity scheme, currency or mode fails before Checkout', async () => {
  for (const fields of [
    { unit_amount: 500 },
    { currency: 'eur' },
    { livemode: true },
    { active: false },
    { recurring: { interval: 'year' } },
    { billing_scheme: 'tiered' },
  ]) {
    const f = fixture();
    Object.assign(f.price, fields);
    assert.equal((await f.click('checkout')).status, 503);
    assert.ok(!f.calls.some((c) => c.pathname === '/v1/checkout/sessions'));
  }
});

test('webhooks reject tampering, old signatures, future signatures and cross-mode events before any transport', async () => {
  const f = fixture();
  for (const args of [
    { tamper: true },
    { timestamp: now() - 301 },
    { timestamp: now() + 310 },
    { live: true },
  ])
    assert.equal((await f.event(args)).status, 400);
  assert.deepEqual(f.calls, []);
  assert.equal((await f.event({ customer: 'cus_Unknown' })).status, 200);
  assert.deepEqual(f.states, []);
});

function renewalFixture() {
  const f = fixture();
  const start = now() - 180;
  f.account.customer = f.sub.customer;
  f.plans = [f.sub];
  f.sub.items.data[0].current_period_start = start;
  Object.assign(f.sub, {
    status: 'active', collection_method: 'charge_automatically',
    latest_invoice: {
      status: 'draft', billing_reason: 'subscription_cycle', auto_advance: true, attempt_count: 0,
      attempted: false, customer: f.sub.customer, livemode: false, currency: 'usd', created: start + 5,
      collection_method: 'charge_automatically',
    },
  });
  return { f, start };
}

test('a draft renewal requests only two hours from the cycle boundary, even on duplicate delivery', async () => {
  const { f, start } = renewalFixture();
  const until = new Date((start + 7200) * 1000).toISOString();
  for (const deliver of [() => f.event(), () => f.click('refresh'), () => f.event()]) {
    assert.equal((await deliver()).status, 200);
    const record = f.states.at(-1);
    assert.equal(record.new_state, 'processing');
    assert.equal(record.subscription_key, f.sub.id);
    assert.equal(record.expires, until);
  }
  assert.equal((await f.click('checkout', { expectedTrial: false })).status, 409);
  f.sub.latest_invoice.status = 'paid';
  assert.equal((await f.event({ type: 'invoice.paid' })).status, 200);
  assert.equal(f.states.at(-1).new_state, 'active');
  assert.equal(f.states.at(-1).expires, new Date(f.sub.items.data[0].current_period_end * 1000).toISOString());
});

test('only an unattempted automatic renewal for the bound account can request temporary access', async () => {
  for (const change of [
    { status: 'open' }, { status: 'uncollectible' }, { status: 'void' }, { customer: 'cus_Other' },
    { billing_reason: 'subscription_create' }, { billing_reason: 'subscription_update' },
    { attempted: true }, { attempt_count: 1 }, { auto_advance: false }, { livemode: true },
    { collection_method: 'send_invoice' }, { currency: 'eur' }, { created: now() - 3600 },
    { created: now() + 7200 }, { created: undefined },
  ]) {
    const { f } = renewalFixture();
    Object.assign(f.sub.latest_invoice, change);
    assert.equal((await f.event()).status, 200);
    assert.equal(f.states[0].expires, null);
  }
  for (const change of [
    { status: 'canceled' }, { status: 'past_due' }, { status: 'unpaid' }, { status: 'incomplete' },
    { pause_collection: {} }, { cancel_at: now() + 60 }, { collection_method: 'send_invoice' },
  ]) {
    const { f } = renewalFixture();
    Object.assign(f.sub, change);
    assert.equal((await f.event()).status, 200);
    assert.equal(f.states[0].expires, null);
  }
  const { f } = renewalFixture();
  delete f.sub.items.data[0].current_period_start;
  assert.equal((await f.event()).status, 200);
  assert.equal(f.states[0].expires, null);
  delete f.sub.id;
  assert.equal((await f.event()).status, 503);
  assert.equal(f.states.length, 1);
});

test('an attempted charge immediately ends processing and a later successful retry restores the month', async () => {
  const { f } = renewalFixture();
  assert.equal((await f.event()).status, 200);
  Object.assign(f.sub.latest_invoice, { status: 'open', attempted: true, attempt_count: 1 });
  assert.equal((await f.event({ type: 'invoice.payment_failed' })).status, 200);
  assert.equal(f.states.at(-1).new_state, 'past_due');
  assert.equal(f.states.at(-1).expires, null);
  f.sub.latest_invoice.status = 'paid';
  assert.equal((await f.event({ type: 'invoice.paid' })).status, 200);
  assert.equal(f.states.at(-1).new_state, 'active');
});

test('webhooks reconcile authoritative status and retry stale revisions without resurrecting access', async () => {
  const f = fixture();
  f.account.customer = 'cus_Saved';
  f.plans = [f.sub];
  const deliver = async (type) => {
    assert.equal((await f.event({ type })).status, 200);
    return f.states.at(-1);
  };
  assert.equal((await deliver()).expires, new Date(f.sub.trial_end * 1000).toISOString());
  f.sub.status = 'active';
  f.sub.cancel_at_period_end = true;
  assert.equal((await deliver('invoice.paid')).canceling, true);
  assert.equal(f.states.at(-1).new_state, 'active');
  assert.equal(
    f.states.at(-1).expires,
    new Date(f.sub.items.data[0].current_period_end * 1000).toISOString(),
  );
  f.sub.latest_invoice.status = 'open';
  assert.equal((await deliver('invoice.payment_failed')).new_state, 'past_due');
  f.sub.latest_invoice.status = 'paid';
  f.contended = true;
  const before = f.states.length;
  assert.equal((await deliver()).new_state, 'canceled');
  assert.equal(f.states.length, before + 2);
  assert.equal((await deliver('customer.subscription.created')).expires, null);
  f.sub.status = 'active';
  f.price.unit_amount = 299;
  assert.equal((await deliver()).new_state, 'paused');
});
