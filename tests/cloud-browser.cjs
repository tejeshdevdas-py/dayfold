'use strict';
// Browser-to-browser flow with the bundled Auth client and real PostgreSQL
// migrations. The simulated email service and HTTP adapter never send data.
const assert = require('node:assert/strict');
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
const engine = process.env.BROWSER || 'chromium';

test(
  'Premium access, guest migration, offline conflicts, expiry and sign-out in ' + engine,
  { timeout: 100000 },
  async (t) => {
    const server = appServer().listen(0, '127.0.0.1');
    t.after(() => server.close());
    await once(server, 'listening');
    const app = 'http://127.0.0.1:' + server.address().port + '/';
    const browser = await { chromium, webkit, firefox }[engine].launch({
      headless: true,
      channel: engine === 'chromium' ? process.env.BROWSER_CHANNEL || undefined : undefined,
    });
    t.after(() => browser.close());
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
      // Exercise both deployment modes without sending any traffic to the
      // actual project named in the distribution's config.js.
      await ctx.route(app + 'config.js', (route) =>
        route.fulfill({
          contentType: 'application/javascript',
          body: 'globalThis.DayfoldConfig = ' + JSON.stringify(hasDefault ? hosted : {}) + ';',
        }),
      );
      await ctx.route('https://*.supabase.co/**', async (route) => {
        const req = route.request(),
          { origin, pathname: path } = new URL(req.url());
        const headers = {
          'access-control-allow-origin': new URL(app).origin,
          'access-control-allow-headers': '*',
          'access-control-allow-methods': 'POST,GET,OPTIONS',
        };
        const reply = (value, status = 200) =>
          route.fulfill({
            status,
            headers,
            contentType: 'application/json',
            body: status === 204 ? '' : JSON.stringify(value),
          });
        if (req.method() === 'OPTIONS') return reply({}, 204);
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
        if (path === '/auth/v1/verify')
          return reply({
            access_token: apiToken,
            token_type: 'bearer',
            expires_in: 3600,
            refresh_token: 'simulated-refresh',
            user,
          });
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
      ['/rest/v1/rpc/dayfold_premium'],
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
