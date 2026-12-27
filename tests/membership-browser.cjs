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
  const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion: 'reduce' });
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
        Object.assign(plan, { owner: true, manual: false, premium: true, status: 'trialing' });
        return reply({ refreshed: true });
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
            ? { enabled }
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
  await click('mb-admin');
  await page.getByText('Saved revisions').waitFor();
  assert.ok(!(await page.locator('#mb-content').innerText()).includes('member@example.test'));
  await page.setViewportSize({ width: 320, height: 750 });
  assert.ok(await page.locator('#modal').evaluate((node) => node.scrollWidth <= node.clientWidth + 1));
  assert.deepEqual(errors, []);
});
