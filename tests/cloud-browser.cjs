'use strict';
// Browser-to-browser flow with the bundled Auth client and real PostgreSQL
// migrations. The simulated email service and HTTP adapter never send data.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { once } = require('node:events');
const { text } = require('node:stream/consumers');
const { test } = require('node:test');
const { chromium, webkit, firefox } = require('playwright');
const appServer = require('../tools/serve.cjs');
const createDatabase = require('./database.cjs');
const provider = 'https://dayfoldexample123456.supabase.co';
const projectKey = 'sb_publishable_' + 'x'.repeat(28);
const hosted = {
  url: 'https://dayfoldhosted1234567.supabase.co',
  publishableKey: 'sb_publishable_' + 'y'.repeat(28),
};
const user = {
  id: '8b061c80-380f-4737-b2a5-75a0ee163bdb',
  email: 'dayfold@example.test',
  aud: 'authenticated',
  role: 'authenticated',
};
const apiToken = 'dayfold-simulated-access';
const session = {
  access_token: apiToken,
  token_type: 'bearer',
  expires_in: 3600,
  refresh_token: 'simulated-refresh',
  user,
};
const engine = process.env.BROWSER || 'chromium';

async function launch(t) {
  const server = appServer().listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const app = 'http://127.0.0.1:' + server.address().port + '/';
  const browser = await { chromium, webkit, firefox }[engine].launch({
    headless: true,
    channel: engine === 'chromium' ? process.env.BROWSER_CHANNEL || undefined : undefined,
  });
  t.after(() => browser.close());
  return { app, browser };
}

// Keep both deployment modes isolated from live services and config.js.
async function mockCloud(ctx, app, defaults, handle) {
  await ctx.routeWebSocket(/^wss:/, ws => ws.close());
  const local = new URL(app).origin;
  await ctx.route(app + 'config.js', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: 'globalThis.DayfoldConfig = ' + JSON.stringify(defaults()) + ';',
    }),
  );
  await ctx.route((url) => url.origin !== local, async (route) => {
    const req = route.request();
    const reply = (value, status = 200) =>
      route.fulfill({
        status,
        headers: {
          'access-control-allow-origin': local,
          'access-control-allow-headers': '*',
          'access-control-allow-methods': 'POST,GET,OPTIONS',
        },
        contentType: 'application/json',
        body: status === 204 ? '' : JSON.stringify(value),
      });
    if (req.method() === 'OPTIONS') return reply({}, 204);
    return handle(req, reply, route);
  });
}

test('Hosted email-link PKCE checks Premium and waits for sync consent in ' + engine, async (t) => {
  const { app, browser } = await launch(t);
  const ctx = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  page.setDefaultTimeout(7500);
  const failures = [],
    calls = [],
    uploads = [];
  let otp, redirect, exchange, grant, upgraded = false;
  page.on('pageerror', (err) => failures.push(err.message));
  await mockCloud(ctx, app, () => ({ ...hosted, detectUpgrade: true, billing: false }), (req, reply) => {
    const { origin, pathname, searchParams } = new URL(req.url());
    calls.push(pathname);
    if (origin !== hosted.url || req.headers().apikey !== hosted.publishableKey) {
      failures.push('Wrong project');
      return reply({}, 400);
    }
    if (pathname === '/auth/v1/otp') {
      otp = req.postDataJSON();
      redirect = searchParams.get('redirect_to');
      return reply({});
    }
    if (pathname === '/auth/v1/token') {
      exchange = req.postDataJSON();
      grant = searchParams.get('grant_type');
      return reply(session);
    }
    if (req.headers().authorization !== 'Bearer ' + apiToken) {
      failures.push('Missing authenticated session');
      return reply({}, 401);
    }
    if (pathname === '/rest/v1/rpc/dayfold_membership')
      return upgraded ? reply({ premium: true, manual: true }) : reply({ code: 'PGRST202' }, 404);
    if (pathname === '/rest/v1/rpc/dayfold_premium') return reply(true);
    if (pathname === '/rest/v1/rpc/dayfold_read')
      return reply(uploads.length ? { revision: 1, planner: uploads[0].new_planner } : { revision: 0, planner: null });
    if (pathname === '/rest/v1/rpc/dayfold_write') {
      uploads.push(req.postDataJSON());
      return reply({ ok: true, revision: 1 });
    }
    failures.push('Unexpected request ' + pathname);
    return reply({}, 404);
  });
  await page.goto(app);
  const guest = () => page.evaluate(() => localStorage.getItem('dayfold.v1'));
  const title = 'Only sync this after consent';
  await page.locator('.toolbar [data-action=new]').click();
  await page.locator('#task-title').fill(title);
  await page.locator('#task-form button[type=submit]').click();
  await page.getByText(title, { exact: true }).waitFor();
  const before = await guest();
  await page.locator('#account-indicator button').click();
  await page.locator('#modal [data-action=connect]').click();
  await page.locator('[name=email]').fill(user.email);
  await page.locator('[data-account-form=login] button[type=submit]').click();
  await page.locator('[name=otp]').waitFor();
  assert.equal(otp.email, user.email);
  assert.equal(otp.code_challenge_method, 's256');
  assert.equal(redirect, app);

  // Follow the simulated confirmation link in the same browser. Only the
  // bundled Auth client can recover the original verifier after navigation.
  await page.goto(redirect + '?code=mock-email-grant');
  await page.locator('#account-indicator').getByText('Review sync', { exact: true }).waitFor();
  assert.equal(page.url(), app, 'The consumed code must be removed from the URL');
  assert.equal(grant, 'pkce');
  assert.equal(exchange.auth_code, 'mock-email-grant');
  assert.equal(createHash('sha256').update(exchange.code_verifier).digest('base64url'), otp.code_challenge);
  assert.deepEqual(calls, [
    '/auth/v1/otp',
    '/auth/v1/token',
    '/rest/v1/rpc/dayfold_membership',
    '/rest/v1/rpc/dayfold_premium',
    '/rest/v1/rpc/dayfold_read',
  ]);
  assert.equal(await guest(), before);
  await page.getByText(title, { exact: true }).waitFor();
  await page.locator('#account-indicator button').click();
  await page.locator('#account-details [data-action=use-local]').waitFor();
  assert.equal(uploads.length, 0);
  await page.locator('#account-details [data-action=use-local]').click();
  await page.locator('#account-indicator').getByText('Synced', { exact: true }).waitFor();
  assert.equal(uploads.length, 1);
  assert.deepEqual(uploads[0].new_planner.tasks.map((task) => task.title), [title]);
  await page.keyboard.press('Escape');
  await page.locator('#side [data-action=settings]').click();
  await page.locator('[data-action=v4-privacy]').click();
  await page.getByText(/This project is using standard sync/).waitFor();
  assert.equal(await page.locator('[data-action=v4-encrypt]').count(), 0);
  upgraded = true;
  await page.locator('#modal [data-action=membership]').click();
  await page.locator('#modal [data-action=mb-refresh]').click();
  await page.getByText(/granted ongoing access/).waitFor();
  assert.equal(uploads.length, 1, 'Upgrading an existing account must not re-upload the planner');
  assert.equal(await guest(), before);
  assert.deepEqual(failures, []);
});

test('a temporary membership failure retries without downgrading the account in ' + engine, async (t) => {
  const { app, browser } = await launch(t);
  const ctx = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  page.setDefaultTimeout(7500);
  const requests = [];
  let restored = false;
  await mockCloud(ctx, app, () => ({ ...hosted, detectUpgrade: true }), (req, reply) => {
    const path = new URL(req.url()).pathname;
    if (path === '/auth/v1/verify') return reply(session);
    if (path === '/auth/v1/user') return reply(user);
    requests.push(path);
    if (path === '/rest/v1/rpc/dayfold_membership') {
      return restored ? reply({ premium: true }) : reply({}, 503);
    }
    if (path === '/rest/v1/rpc/dayfold_read') return reply({ revision: 0, planner: null });
    return reply({}, 403);
  });
  await page.goto(app);
  await page.locator('#account-indicator button').click();
  await page.locator('#modal [data-action=connect]').click();
  await page.locator('[name=email]').fill(user.email);
  await page.locator('[data-action=enter-code]').click();
  await page.locator('[name=otp]').fill('12345678');
  await page.locator('[data-account-form=verify] button[type=submit]').click();
  const status = (label) => page.locator('#account-indicator').getByText(label, { exact: true }).waitFor();
  await status('Offline');
  assert.ok(requests.length && requests.every(p => p === '/rest/v1/rpc/dayfold_membership'));
  restored = true;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await status('Review sync');
  assert.deepEqual(requests.slice(-2), ['/rest/v1/rpc/dayfold_membership', '/rest/v1/rpc/dayfold_read']);
});

test(
  'Premium access, guest migration, offline conflicts, expiry and sign-out in ' + engine,
  { timeout: 100000 },
  async (t) => {
    const { app, browser } = await launch(t);
    const failures = [],
      requests = [],
      hostedRequests = [],
      denied = [];
    const db = await createDatabase();
    t.after(() => db.close());
    await db.query('insert into auth.users(id) values ($1)', [user.id]);
    await db.exec(
      "set role authenticated; set request.jwt.claims = '" +
        JSON.stringify({ sub: user.id, role: 'authenticated' }) +
        "'",
    );
    const read = async () => (await db.query('select public.dayfold_read() as planner')).rows[0].planner;
    async function premium(enabled) {
      // Only a database administrator can change the entitlement. Restore the
      // authenticated role before servicing the next simulated browser call.
      await db.transaction(async (tx) => {
        await tx.exec('reset role');
        await tx.query(
          `insert into dayfold_private.premium_accounts(user_id, expires_at)
           values ($1, case when $2::boolean then null else now() - interval '1 minute' end)
           on conflict (user_id) do update set expires_at = excluded.expires_at`,
          [user.id, enabled],
        );
        await tx.exec('set role authenticated');
      });
    }
    async function device(hasDefault = false) {
      const ctx = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce' });
      const page = await ctx.newPage();
      page.setDefaultTimeout(7500);
      page.on('pageerror', (err) => failures.push(err.message));
      let disconnected = false,
        onLogout;
      await mockCloud(ctx, app, () => (hasDefault ? hosted : {}), async (req, reply, route) => {
        const { origin, pathname: path } = new URL(req.url());
        const isHosted = origin === hosted.url;
        (isHosted ? hostedRequests : requests).push(path);
        if (disconnected) return route.abort('internetdisconnected');
        if (
          (!isHosted && origin !== provider) ||
          req.headers().apikey !== (isHosted ? hosted.publishableKey : projectKey)
        ) {
          failures.push('Wrong project');
          return reply({}, 400);
        }
        if (path === '/auth/v1/otp') return reply({});
        if (path === '/auth/v1/verify') return reply(session);
        if (req.headers().authorization !== 'Bearer ' + apiToken) {
          failures.push('No user token');
          return reply({}, 401);
        }
        if (path === '/auth/v1/user') return reply(user);
        if (path === '/auth/v1/logout') {
          if (onLogout) await onLogout();
          return reply({}, 204);
        }
        if (isHosted) {
          if (path === '/rest/v1/rpc/dayfold_premium') return reply(false);
          failures.push('Unexpected hosted request ' + path);
          return reply({}, 403);
        }
        try {
          if (path === '/rest/v1/rpc/dayfold_membership')
            return reply((await db.query('select public.dayfold_membership() as info')).rows[0].info);
          if (path === '/rest/v1/rpc/dayfold_premium')
            return reply((await db.query('select public.dayfold_premium() as active')).rows[0].active);
          if (path === '/rest/v1/rpc/dayfold_export')
            return reply((await db.query('select public.dayfold_export() as planner')).rows[0].planner);
          if (path === '/rest/v1/rpc/dayfold_read') return reply(await read());
          if (path === '/rest/v1/rpc/dayfold_write') {
            const { expected_revision, new_planner } = req.postDataJSON();
            const result = await db.query('select public.dayfold_write($1, $2::jsonb) as result', [
              expected_revision,
              JSON.stringify(new_planner),
            ]);
            return reply(result.rows[0].result);
          }
        } catch (error) {
          if (error.code === '42501') {
            denied.push(path);
            return reply({ code: error.code, message: error.message }, 403);
          }
          failures.push(path + ': ' + error.message);
          return reply({}, 500);
        }
        failures.push('Unexpected request ' + path);
        return reply({}, 404);
      });
      await page.goto(app);
      await page.locator('.row').first().waitFor();
      const click = (sel) => page.locator(sel).click();
      const press = (action) => click('#modal [data-action="' + action + '"]');
      const sync = async (label) =>
        page.locator('#account-indicator').getByText(label, { exact: true }).waitFor();
      const add = async (title) => {
        await click('.toolbar [data-action=new]');
        await page.locator('#task-title').fill(title);
        await click('#task-form button[type=submit]');
        await page.getByText(title, { exact: true }).first().waitFor();
      };
      const close = () => page.keyboard.press('Escape');
      async function signIn(expected = 'Review sync') {
        await click('#side [data-action=settings]');
        await click('#account-card [data-action=account]');
        await press('connect');
        if (hasDefault) await press('personal-project');
        await page.locator('[name=url]').fill(provider);
        await page.locator('[name=publishableKey]').fill(projectKey);
        await click('[data-account-form=configure] button[type=submit]');
        await page.locator('[name=email]').fill(user.email);
        await click('[data-account-form=login] button[type=submit]');
        await page.locator('[name=otp]').fill('12345678');
        await click('[data-account-form=verify] button[type=submit]');
        await sync(expected);
      }
      const edit = async (title, next) => {
        await page.locator('.row .task-title').filter({ hasText: title }).first().click();
        await page.locator('#task-title').fill(next);
        await click('#task-form button[type=submit]');
        await page.locator('.row .task-title').filter({ hasText: next }).waitFor();
      };
      const refresh = async () => {
        await click('#account-indicator button');
        if (await page.locator('#account-details [data-action=sync-now]').isVisible())
          await press('sync-now');
      };
      return {
        page,
        add,
        signIn,
        sync,
        press,
        close,
        edit,
        refresh,
        enableHosted: () => {
          hasDefault = true;
        },
        offline: (value) => {
          disconnected = value;
        },
        duringLogout: (fn) => {
          onLogout = fn;
        },
      };
    }
    const a = await device(true),
      b = await device();
    await a.add('Plan the workshop');
    assert.equal(requests.length, 0, 'Guest planner contacted cloud');
    await a.signIn('Premium locked');
    assert.deepEqual(
      requests.filter((path) => path.startsWith('/rest/v1/rpc/')),
      ['/rest/v1/rpc/dayfold_membership'],
      'An unentitled sign-in must not read or upload planner data',
    );
    await premium(true);
    await a.press('check-premium');
    await a.sync('Review sync');
    assert.equal((await read()).revision, 0, 'No upload before explicit consent');
    // A second tab changes the guest after the consent dialog has appeared.
    const writer = await a.page.context().newPage();
    await writer.goto(app + 'mark.svg');
    const changeStorage = (key, title) =>
      writer.evaluate(
        ({ key, title }) => {
          const snapshot = JSON.parse(localStorage.getItem(key));
          snapshot.tasks.find((t) => !t.sample).title = title;
          localStorage.setItem(key, JSON.stringify(snapshot));
        },
        { key, title },
      );
    await changeStorage('dayfold.v1', 'New local title');
    await a.page.locator('.row .task-title').filter({ hasText: 'New local title' }).waitFor();
    await a.press('use-local');
    await a.page.locator('#modal .error').filter({ hasText: 'local planner changed' }).waitFor();
    assert.equal((await read()).revision, 0, 'Stale consent uploaded a newer guest planner');
    await a.press('use-local');
    await a.sync('Synced');
    await a.close();
    assert.deepEqual(
      (await read()).planner.tasks.map((t) => t.title),
      ['New local title'],
    );
    await a.edit('New local title', 'Plan the workshop');
    await a.sync('Synced');
    await b.add('Local note');
    await b.signIn();
    await b.press('use-remote');
    await b.sync('Synced');
    await b.close();
    await b.page.getByText('Plan the workshop', { exact: true }).waitFor();
    assert.equal(await b.page.getByText('Local note').count(), 0);
    // Installing a hosted default must leave an existing personal session and
    // account store intact, even though its login UI now offers a new option.
    b.enableHosted();
    await b.page.reload();
    await b.sync('Synced');
    await b.page.getByText('Plan the workshop', { exact: true }).waitFor();
    assert.deepEqual(hostedRequests, []);
    b.offline(true);
    await b.edit('Plan the workshop', 'Offline title');
    await b.sync('Offline');
    await a.edit('Plan the workshop', 'Online title');
    await a.sync('Synced');
    await a.add('Keep this other task');
    await a.sync('Synced');
    b.offline(false);
    await b.refresh();
    await b.sync('Review conflicts');
    b.page.once('dialog', (d) => d.accept());
    await b.press('use-local');
    await b.sync('Synced');
    assert.deepEqual(
      (await read()).planner.tasks.map((t) => t.title),
      ['Keep this other task', 'Offline title'],
    );
    const accountKey = 'dayfold.auth.dayfoldexample123456.planner.' + user.id;
    const timerKey = accountKey + '.focus.v1';
    await b.page.evaluate(
      (key) => localStorage.setItem(key, JSON.stringify({ started: Date.now() })),
      timerKey,
    );
    b.page.once('dialog', (d) => d.dismiss());
    await b.press('signout');
    assert.ok(await b.page.evaluate((key) => localStorage.getItem(key), timerKey));
    b.page.once('dialog', (d) => d.accept());
    await b.press('signout');
    await b.page.getByText('Local note', { exact: true }).waitFor();
    assert.equal(await b.page.evaluate((key) => localStorage.getItem(key), timerKey), null);
    assert.equal(await b.page.locator('.row .task-title').filter({ hasText: 'Offline title' }).count(), 0);
    await b.page.reload();
    await b.page.getByText('Local note', { exact: true }).waitFor();
    await b.page.locator('#account-indicator button').click();
    await b.press('connect');
    await b.page.getByText(new URL(provider).hostname, { exact: false }).waitFor();
    await b.press('disconnect');
    await b.page.getByText(new URL(hosted.url).hostname, { exact: false }).waitFor();
    assert.equal(await b.page.evaluate(() => localStorage.getItem('dayfold.project.v2')), null);
    await b.page.locator('[name=email]').fill(user.email);
    await b.page.locator('[data-account-form=login] button[type=submit]').click();
    await b.page.locator('[name=otp]').waitFor();
    // A user returning with an email code after a reload need not request it again.
    await b.page.reload();
    await b.page.locator('#account-indicator button').click();
    await b.press('connect');
    await b.page.locator('[name=email]').fill(user.email);
    await b.press('enter-code');
    await b.page.locator('[name=otp]').fill('12345678');
    await b.page.locator('[data-account-form=verify] button[type=submit]').click();
    await b.sync('Premium locked');
    assert.deepEqual(hostedRequests, ['/auth/v1/otp', '/auth/v1/verify', '/rest/v1/rpc/dayfold_premium']);
    await b.page.getByText('Local note', { exact: true }).waitFor();
    await b.press('signout');
    await a.refresh();
    await a.sync('Synced');
    await a.close();
    await a.page.getByText('Offline title', { exact: true }).waitFor();
    assert.equal(await b.page.evaluate((key) => localStorage.getItem(key), accountKey), null);
    // Let PostgreSQL revoke a running session. An edit made before the client
    // learns about expiry must stay local, and the cloud copy remains portable.
    const beforeExpiry = await read();
    const writes = () => requests.filter((path) => path === '/rest/v1/rpc/dayfold_write').length;
    const priorWrites = writes();
    await premium(false);
    await a.edit('Offline title', 'Changes made after expiry');
    await a.sync('Premium locked');
    assert.ok(denied.includes('/rest/v1/rpc/dayfold_read'), 'Expected a server-side entitlement denial');
    assert.equal(writes(), priorWrites, 'The client tried to write after a denied read');
    const retained = await a.page.evaluate((key) => JSON.parse(localStorage.getItem(key)), accountKey);
    assert.deepEqual(
      retained.tasks.map((task) => task.title),
      ['Keep this other task', 'Changes made after expiry'],
    );
    await a.page.locator('#account-indicator button').click();
    const [download] = await Promise.all([
      a.page.waitForEvent('download', { timeout: 7500 }),
      a.page.locator('#account-details [data-action=cloud-export]').click(),
    ]);
    assert.ok(requests.includes('/rest/v1/rpc/dayfold_export'));
    assert.deepEqual(JSON.parse(await text(await download.createReadStream())), beforeExpiry.planner);
    await premium(true);
    await a.press('check-premium');
    await a.sync('Synced');
    assert.deepEqual((await read()).planner, retained, 'Renewal lost the local edit');
    await a.close();
    a.duringLogout(() => changeStorage(accountKey, 'Changed during sign-out'));
    await a.refresh();
    await a.sync('Synced');
    await a.press('signout');
    await a.page.locator('#toast').filter({ hasText: 'Recent edits remain' }).waitFor();
    assert.equal(
      await writer.evaluate((key) => JSON.parse(localStorage.getItem(key)).tasks[0].title, accountKey),
      'Changed during sign-out',
    );
    assert.deepEqual(failures, []);
  },
);
