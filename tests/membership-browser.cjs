'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { chromium, firefox, webkit } = require('playwright');
const server = require('../tools/serve.cjs');

test('membership, OAuth options, manual access, owner insights and protected Stripe handoff', async (t) => {
  const site = server().listen(0, '127.0.0.1');
  t.after(() => site.close());
  await once(site, 'listening');
  const home = 'http://127.0.0.1:' + site.address().port + '/';
  const engine = process.env.BROWSER || 'chromium';
  const browser = await { chromium, firefox, webkit }[engine].launch({
    headless: true,
    channel: engine === 'chromium' ? process.env.BROWSER_CHANNEL || undefined : undefined,
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion: 'reduce', timezoneId: 'Asia/Kolkata' });
  await page.clock.install();
  page.setDefaultTimeout(5000);
  const config = {
    url: 'https://dayfoldexample123456.supabase.co',
    publishableKey: 'sb_publishable_' + 'x'.repeat(28),
    google: true,
    apple: true,
  };
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  const plan = { premium: false, status: 'none', owner: false, trialUsed: false };
  const checkouts = [];
  let enabled = false;
  let portal = false;
  let portals = 0;
  let refreshes = 0;
  await page.route(home + 'config.js', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: 'globalThis.DayfoldConfig=' + JSON.stringify(config),
    }),
  );
  await page.route(
    (url) => url.origin !== new URL(home).origin,
    (route) => {
      const req = route.request(),
        url = new URL(req.url());
      const reply = (value, status = 200) =>
        route.fulfill({
          status,
          contentType: 'application/json',
          headers: {
            'access-control-allow-origin': new URL(home).origin,
            'access-control-allow-headers': '*',
            'access-control-allow-methods': 'POST,GET,OPTIONS',
          },
          body: JSON.stringify(value),
        });
      if (req.method() === 'OPTIONS') return reply({});
      if (url.origin !== config.url) {
        errors.push('Unexpected host');
        return route.abort();
      }
      if (url.pathname === '/auth/v1/verify')
        return reply({
          access_token: 'test',
          expires_in: 3600,
          token_type: 'bearer',
          refresh_token: 'mock',
          user: { id: '8b061c80-380f-4737-b2a5-75a0ee163bdb', email: 'member@example.test' },
        });
      if (url.pathname.endsWith('dayfold_premium')) return reply(false);
      if (url.pathname.endsWith('dayfold_membership')) return reply(plan);
      if (url.pathname.endsWith('dayfold_admin'))
        return reply({
          accounts: 120,
          premium: 56,
          trials: 3,
          subscribers: 42,
          processing: 2,
          planners: 89,
          writes: 2000,
          devices: 17,
          queued: 10,
          delayed: 2,
          recent: { sent: 28, retried: 3, expired: 2, discarded: 1 },
        });
      if (url.pathname.endsWith('dayfold-billing') && req.postDataJSON().action === 'refresh') {
        refreshes++;
        if (refreshes === 1) return reply({ refreshed: false });
        if (refreshes === 2)
          Object.assign(plan, { owner: true, manual: false, premium: true, status: 'trialing' });
        return reply({ refreshed: true });
      }
      if (url.pathname.endsWith('dayfold-billing') && req.postDataJSON().action === 'portal') {
        portals++;
        return reply({ url: 'https://billing.stripe.com.invalid/' });
      }
      if (url.pathname.endsWith('dayfold-billing') && req.postDataJSON().action === 'checkout') {
        checkouts.push(req.postDataJSON().expectedTrial);
        if (checkouts.length === 1) {
          Object.assign(plan, { trialUsed: true, status: 'canceled' });
          return reply({}, 409);
        }
        if (checkouts.length === 2) return reply({}, 422);
      }
      if (url.pathname.endsWith('dayfold-billing'))
        return reply(
          req.postDataJSON().action === 'status'
            ? { enabled, portal }
            : { url: 'https://checkout.stripe.com.invalid/' },
        );
      errors.push(url.pathname);
      return route.abort();
    },
  );
  const click = (name) => page.locator('#modal [data-action="' + name + '"]').click();
  await page.goto(home);
  await page.locator('#side [data-action=settings]').click();
  await click('membership');
  await page.getByText('Free on this device').waitFor();
  await click('connect');
  await page.getByText('Continue with Google').waitFor();
  await page.getByText('Continue with Apple').waitFor();
  await page.locator('[name=email]').fill('member@example.test');
  await click('enter-code');
  await page.locator('[name=otp]').fill('12345678');
  await page.locator('[data-account-form=verify] button[type=submit]').click();
  await page.locator('#account-indicator').getByText('Premium locked').waitFor();
  await click('membership');
  await page.getByText(/Online checkout is unavailable/).waitFor();
  assert.equal(await page.locator('[data-action=mb-admin],[data-action=mb-checkout]').count(), 0);
  enabled = true;
  await click('mb-refresh');
  await page.getByText('Review free trial').waitFor();
  await click('mb-checkout');
  await page.getByText(/Your plan changed/).waitFor();
  await page.getByText('Review subscription').waitFor();
  await page.getByText(/Subscribe for US\$4.99 per month/).waitFor();
  assert.equal(await page.getByText('Review free trial').count(), 0);
  assert.deepEqual(checkouts, [true]);
  assert.equal(page.url(), home);
  await click('mb-checkout');
  await page.getByText(/earlier checkout expires/).waitFor();
  assert.deepEqual(checkouts, [true, false]);
  await click('mb-checkout');
  await page.getByText(/Could not open Stripe/).waitFor();
  assert.deepEqual(checkouts, [true, false, false]);
  assert.equal(page.url(), home);
  assert.equal(refreshes, 0);
  Object.assign(plan, { owner: true, manual: true, premium: true, customer: true });
  await click('mb-refresh');
  await page.getByText(/granted ongoing access/).waitFor();
  assert.equal(refreshes, 0);
  await click('mb-refresh');
  await page.getByText(/Could not confirm your latest Stripe status/).waitFor();
  await page.getByText(/granted ongoing access/).waitFor();
  await click('mb-refresh');
  await page.getByText('Free trial.', { exact: true }).waitFor();
  assert.equal(refreshes, 2);

  // A renewal already belongs to this Stripe customer. Never offer another
  // checkout, even after the temporary entitlement expires.
  const until = await page.evaluate(() => new Date(Date.now() + 60_000).toISOString());
  const localDeadline = await page.evaluate((value) =>
    new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'long' }).format(new Date(value)), until);
  const panel = page.locator('#mb-content');
  Object.assign(plan, { status: 'processing', until });
  await click('mb-refresh');
  await panel.getByText('Payment processing', { exact: true }).waitFor();
  await panel.getByText(/automatic renewal/).waitFor();
  await panel.getByText('Open Stripe portal').waitFor();
  assert.ok((await panel.textContent()).includes(localDeadline));
  assert.doesNotMatch(await panel.innerText(), /Renews|Last period ended|Subscription access is paused/);
  assert.equal(await panel.locator('[data-action=mb-checkout]').count(), 0);
  assert.equal(refreshes, 3);
  plan.premium = false;
  await page.clock.fastForward(61_000);
  await panel.getByText(/confirmation window expired/).waitFor();
  await panel.getByText('Free plan', { exact: true }).waitFor();
  await panel.getByText('Open Stripe portal').waitFor();
  assert.equal(refreshes, 3);
  assert.ok((await panel.textContent()).includes(localDeadline));
  assert.equal(await panel.locator('[data-action=mb-checkout]').count(), 0);
  await click('mb-portal');
  await page.getByText(/Could not open Stripe/).waitFor();
  assert.equal(portals, 1);
  assert.equal(page.url(), home);
  // An unbound renewal has no temporary grant or deadline.
  plan.until = null;
  await click('mb-refresh');
  await panel.locator('.mb-warning').filter({
    hasText: /Subscription access is paused until Stripe confirms payment/,
    hasNotText: /expired on/,
  }).waitFor();
  await panel.getByText('Open Stripe portal').waitFor();
  assert.equal(await panel.locator('[data-action=mb-checkout]').count(), 0);
  assert.doesNotMatch(await panel.innerText(), /expired on|Invalid Date/);
  // An independent grant survives. The portal remains available even if
  // new checkouts are disabled by the administrator.
  Object.assign(plan, { manual: true, premium: true, until });
  enabled = false;
  portal = true;
  await click('mb-refresh');
  await panel.getByText('Dayfold Premium', { exact: true }).waitFor();
  await panel.getByText(/granted ongoing access/).waitFor();
  await panel.getByText(/Premium grant is separate/).waitFor();
  await panel.getByText('Open Stripe portal').waitFor();
  assert.equal(await panel.locator('[data-action=mb-checkout]').count(), 0);
  Object.assign(plan, {
    status: 'active', manual: false, until: new Date(Date.parse(until) + 30 * 86400000).toISOString(),
  });
  await click('mb-refresh');
  await panel.getByText(/Monthly subscription · Renews/).waitFor();
  assert.doesNotMatch(await panel.innerText(), /Payment processing|confirmation window expired/);
  assert.equal(refreshes, 6);
  assert.deepEqual(checkouts, [true, false, false]);
  await click('mb-admin');
  await page.getByText('Saved revisions').waitFor();
  assert.equal(await panel.getByText('Processing renewals').locator('+ dd').textContent(), '2');
  assert.ok(!(await page.locator('#mb-content').innerText()).includes('member@example.test'));
  await page.setViewportSize({ width: 320, height: 750 });
  assert.ok(await page.locator('#modal').evaluate((node) => node.scrollWidth <= node.clientWidth + 1));
  assert.deepEqual(errors, []);
});
