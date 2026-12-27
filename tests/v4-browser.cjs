'use strict';

// Keep the app, Auth, Web Crypto, IndexedDB and SQL migrations real. Every
// external request is intercepted, including the Realtime transport.
const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { chromium, firefox, webkit } = require('playwright');
const serve = require('../tools/serve.cjs');
const createDatabase = require('./database.cjs');
const engine = process.env.BROWSER || 'chromium';
const project = {
  url: 'https://dayfoldexample123456.supabase.co',
  publishableKey: 'sb_publishable_' + 'x'.repeat(28),
  realtime: true,
  detectUpgrade: true,
};
const user = {
  id: '8b061c80-380f-4737-b2a5-75a0ee163bdb',
  email: 'v4@example.test',
  role: 'authenticated',
  aud: 'authenticated',
};
const session = {
  access_token: 'simulated-v4-access',
  refresh_token: 'simulated-v4-refresh',
  token_type: 'bearer',
  expires_in: 3600,
  user,
};
const passphrase = 'Example fixture only 456';
const accountKey = 'dayfold.auth.dayfoldexample123456.planner.' + user.id;

function fakeTransport() {
  window.DayRealtime = {
    RealtimeClient: class {
      async setAuth() {}
      channel() {
        return this;
      }
      on(type, filter, callback) {
        window.feed = {
          type,
          filter,
          closed: false,
          emit: (owner_id, revision) => callback({ new: { owner_id, revision } }),
        };
        return this;
      }
      subscribe(status) {
        status('SUBSCRIBED');
      }
      disconnect() {
        window.feed.closed = true;
      }
    },
  };
}

async function setup(t, db, contexts) {
  const server = serve().listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const app = 'http://127.0.0.1:' + server.address().port + '/';
  const browser = await { chromium, firefox, webkit }[engine].launch({
    headless: true,
    channel: engine === 'chromium' ? process.env.BROWSER_CHANNEL || undefined : undefined,
  });
  t.after(() => browser.close());
  const ctx = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', locale: 'en-US' });
  contexts?.push(ctx);
  const errors = [],
    calls = [];
  ctx.on('weberror', (e) => errors.push(e.error().message));
  t.after(() => assert.deepEqual(errors, []));
  await ctx.routeWebSocket(/^wss?:/, (socket) => socket.close());
  await ctx.route('**/*', async (route) => {
    const req = route.request(),
      url = new URL(req.url());
    if (url.origin === new URL(app).origin) {
      if (url.pathname === '/config.js')
        return route.fulfill({
          contentType: 'application/javascript',
          body: 'window.DayfoldConfig=' + JSON.stringify(db ? project : {}) + ';',
        });
      if (url.pathname === '/vendor/realtime.js')
        return route.fulfill({
          contentType: 'application/javascript',
          body: '(' + fakeTransport.toString() + ')();',
        });
      return route.continue();
    }
    const reply = (data, status = 200) =>
      route.fulfill({
        status,
        headers: {
          'access-control-allow-origin': new URL(app).origin,
          'access-control-allow-methods': 'GET,POST,OPTIONS',
          'access-control-allow-headers': '*',
        },
        contentType: 'application/json',
        body: status === 204 ? '' : JSON.stringify(data),
      });
    if (!db || url.origin !== project.url) {
      errors.push('Unexpected request outside the fixture');
      return route.abort();
    }
    if (req.method() === 'OPTIONS') return reply({}, 204);
    if (req.headers().apikey !== project.publishableKey) return reply({}, 401);
    const path = url.pathname;
    if (path === '/auth/v1/otp') return reply({});
    if (path === '/auth/v1/verify') return reply(session);
    if (req.headers().authorization !== 'Bearer ' + session.access_token) return reply({}, 401);
    if (path === '/auth/v1/user') return reply(user);
    if (path === '/auth/v1/logout') return reply({}, 204);
    const { expected_revision, new_planner, envelope, wanted } = req.postDataJSON();
    const name = path.split('/').pop();
    calls.push({ name, body: req.postData() });
    const sql = {
      dayfold_membership: ['select public.dayfold_membership() as result', []],
      dayfold_premium: ['select public.dayfold_premium() as result', []],
      dayfold_read: ['select public.dayfold_read() as result', []],
      dayfold_write: [
        'select public.dayfold_write($1,$2::jsonb) as result',
        [expected_revision, JSON.stringify(new_planner)],
      ],
      dayfold_seal: [
        'select public.dayfold_seal($1,$2::jsonb) as result',
        [expected_revision, JSON.stringify(envelope)],
      ],
      dayfold_versions: ['select public.dayfold_versions($1) as result', [wanted]],
    }[name];
    if (!sql) {
      errors.push('Unexpected RPC ' + name);
      return reply({}, 404);
    }
    try {
      return reply((await db.query(...sql)).rows[0].result);
    } catch (e) {
      errors.push(e.message);
      return reply({}, 500);
    }
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8500);
  await page.goto(app);
  await page.locator('.row').first().waitFor();
  const press = (name) =>
    page
      .locator('#modal [data-action="' + name + '"]')
      .first()
      .click();
  const visible = (title) => page.locator('.row .task-title').filter({ hasText: title }).first().waitFor();
  const add = async (title, alert = false) => {
    await page.locator('.toolbar [data-action=new]').click();
    await page.locator('#task-title').fill(title);
    if (alert) {
      await page.locator('#task-form [name=time]').fill('17:00');
      await page.locator('#task-form [name=reminder]').selectOption('15');
    }
    await page.locator('#task-form button[type=submit]').click();
    await visible(title);
  };
  const privacy = async () => {
    await page.locator('#side [data-action=settings]').click();
    await press('v4-privacy');
  };
  const status = (label) => page.locator('#account-indicator').getByText(label, { exact: true }).waitFor();
  const close = () => page.keyboard.press('Escape');
  return { page, app, calls, press, add, visible, privacy, status, close };
}

test('device history survives reload, restores safely, and drives compact Today in ' + engine, async (t) => {
  const { page, app, press, add, visible, privacy, close } = await setup(t);
  const original = 'Draft for <review>',
    newer = 'Later edit';
  await add(original);
  await add(newer);
  await page.evaluate(() => DayHistory.list('dayfold.v1')); // Wait for the queued IDB commit.
  await page.reload();
  await visible(newer);
  await privacy();
  await press('v4-history');
  await press('v4-version');
  const review = page.locator('#modal .v4-list');
  await review.getByText(original, { exact: true }).waitFor();
  assert.equal((await review.innerText()).includes(newer), false);
  page.once('dialog', (d) => d.dismiss());
  await press('v4-restore');
  assert.ok(await review.isVisible());
  page.once('dialog', (d) => d.accept());
  await press('v4-restore');
  await page.locator('#modal').waitFor({ state: 'hidden' });
  await page.reload();
  await visible(original);
  assert.equal(await page.getByText(newer, { exact: true }).count(), 0);
  await privacy();
  await press('v4-history');
  await press('v4-version');
  await review.getByText(newer, { exact: true }).waitFor();
  // Another tab edits after review. Restoring this stale preview must never
  // overwrite the new task, even if the user previously confirmed a restore.
  const writer = await page.context().newPage();
  writer.setDefaultTimeout(8500);
  await writer.goto(app);
  await writer.locator('.toolbar [data-action=new]').click();
  await writer.locator('#task-title').fill('Other tab');
  await writer.locator('#task-form button[type=submit]').click();
  await visible('Other tab');
  await writer.close();
  await press('v4-restore');
  await page.locator('#modal .error').filter({ hasText: 'changed' }).waitFor();
  await close();
  await visible('Other tab');
  // Cold-start the widget in a separate document.
  await page.goto(app + 'index.html#widget');
  await page.locator('.v4-widget').waitFor();
  assert.equal(new URL(page.url()).hash, '');
  await page.locator('.v4-today').getByText(original, { exact: true }).click();
  assert.equal(await page.locator('#task-title').inputValue(), original);
  await close();
  await page.reload();
  await page.waitForFunction(() => window.DayfoldWidgetSnapshot?.()?.length === 2);
  const snapshot = await page.evaluate(
    (title) => DayfoldWidgetSnapshot().find((item) => item.title === title),
    original,
  );
  assert.deepEqual(Object.keys(snapshot).sort(), ['id', 'time', 'title']);
  assert.equal(snapshot.title, original);
  await page.goto(app + 'index.html#task=' + snapshot.id);
  assert.equal(await page.locator('#task-title').inputValue(), original);
  await close();
  await page.goto(app + 'index.html#widget');
  await press('v4-quick');
  await page.locator('#task-title').fill('Widget task');
  await page.locator('#task-form button[type=submit]').click();
  await visible('Widget task');
  await privacy();
  await press('v4-history');
  page.once('dialog', (d) => d.accept());
  await press('v4-clear');
  await page.getByText('No earlier versions yet.', { exact: true }).waitFor();
  await close();
  await visible('Widget task');
});

test(
  'authenticated revision hints, cloud encryption, reload and unlock in ' + engine,
  { timeout: 90000 },
  async (t) => {
    const db = await createDatabase();
    const contexts = [];
    t.after(async () => {
      for (const context of contexts) await context.unrouteAll({ behavior: 'wait' });
      await db.close();
    });
    await db.query('insert into auth.users(id) values($1)', [user.id]);
    await db.query('insert into dayfold_private.premium_accounts(user_id) values($1)', [user.id]);
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub: user.id })]);
    const read = async () => (await db.query('select public.dayfold_read() as data')).rows[0].data;
    const { page, calls, add, press, visible, privacy, status, close } = await setup(t, db, contexts);
    const title = 'Private appointment',
      remote = 'Updated on another device';
    await add(title, true);
    await page.locator('#account-indicator button').click();
    await press('connect');
    await page.locator('[name=email]').fill(user.email);
    await page.locator('[data-account-form=login] button[type=submit]').click();
    await page.locator('[name=otp]').fill('12345678');
    await page.locator('[data-account-form=verify] button[type=submit]').click();
    await status('Review sync');
    assert.equal((await read()).revision, 0);
    await press('use-local');
    await status('Synced');
    await close();
    await page.waitForFunction(() => !!window.feed);
    assert.equal(await page.evaluate(() => feed.filter.filter), 'owner_id=eq.' + user.id);
    const first = await read();
    assert.equal(first.planner.tasks[0].title, title);
    first.planner.tasks[0].title = remote;
    const result = await db.query('select public.dayfold_write($1,$2::jsonb) as update', [
      first.revision,
      JSON.stringify(first.planner),
    ]);
    const revision = result.rows[0].update.revision;
    // An unrelated account's high revision must not suppress the real owner's signal.
    await page.evaluate(
      ({ owner, revision }) => {
        feed.emit('another-account', revision + 5);
        feed.emit(owner, revision);
        feed.emit(owner, revision);
      },
      { owner: user.id, revision },
    );
    await visible(remote);
    await status('Synced');
    await privacy();
    await press('v4-encrypt');
    const form = page.locator('form[data-module=v4]');
    const submit = () => form.locator('button[type=submit]').click();
    await form.locator('[name=pass]').fill(passphrase);
    await form.locator('[name=repeat]').fill(passphrase);
    await form.locator('[type=checkbox]').check();
    await submit();
    await form.waitFor({ state: 'hidden' });
    await status('Synced');
    const encrypted = await read();
    assert.equal(encrypted.planner.version, 4);
    assert.equal(encrypted.planner.tasks[0].title, 'Dayfold reminder');
    assert.equal(encrypted.planner.tasks[0].reminder, 15);
    assert.ok(!JSON.stringify(encrypted).includes(remote));
    const second = 'After encryption';
    await add(second);
    await status('Synced');
    const sealed = await read();
    assert.equal(sealed.revision, encrypted.revision + 1);
    assert.equal(sealed.planner.version, 4);
    assert.ok(!JSON.stringify(sealed).includes(second));
    await page.reload();
    await status('Sync paused');
    await visible(second);
    const offline = 'Local edit while cloud locked';
    await add(offline);
    await status('Sync paused');
    assert.equal((await read()).revision, sealed.revision);
    await privacy();
    await press('v4-unlock');
    await form.locator('[name=pass]').fill(passphrase);
    await submit();
    await form.waitFor({ state: 'hidden' });
    await status('Synced');
    await visible(offline);
    const resumed = await read();
    assert.equal(resumed.revision, sealed.revision + 1);
    assert.equal(resumed.planner.version, 4);
    assert.ok(!JSON.stringify(resumed).includes(offline));
    assert.ok(calls.every((call) => !call.body.includes(passphrase)));
    assert.ok(
      calls.filter((call) => call.name === 'dayfold_seal').every((call) => !call.body.includes(remote)),
    );
    assert.equal(
      await page.evaluate((p) => JSON.stringify([localStorage, sessionStorage]).includes(p), passphrase),
      false,
    );
    await privacy();
    await press('v4-archives');
    await press('v4-cloud-version');
    await page.locator('#modal .v4-list').getByText(second, { exact: true }).waitFor();
    assert.equal(await page.locator('#modal .v4-list').getByText(offline, { exact: true }).count(), 0);
    await close();
    await page.locator('#account-indicator button').click();
    await press('signout');
    await visible(title);
    assert.equal(await page.evaluate((k) => localStorage.getItem(k), accountKey), null);
    assert.deepEqual(await page.evaluate((k) => DayHistory.list(k), accountKey), []);
    assert.equal(await page.evaluate(() => feed.closed), true);

    // A brand new browser has no local snapshot, sync record or encryption key.
    // It needs the passphrase and explicit consent before downloading the planner.
    const other = await setup(t, db, contexts);
    const fresh = other.page;
    await fresh.locator('#account-indicator button').click();
    await other.press('connect');
    await fresh.locator('[name=email]').fill(user.email);
    await fresh.locator('[data-account-form=login] button[type=submit]').click();
    await fresh.locator('[name=otp]').fill('12345678');
    await fresh.locator('[data-account-form=verify] button[type=submit]').click();
    await other.status('Sync paused');
    await other.close();
    assert.equal(await fresh.evaluate((k) => localStorage.getItem(k), accountKey), null);
    await other.privacy();
    await other.press('v4-unlock');
    await fresh.locator('[name=pass]').fill(passphrase);
    await fresh.locator('form[data-module=v4] button[type=submit]').click();
    await other.status('Review sync');
    await fresh.locator('#modal').waitFor({ state: 'hidden' });
    await fresh.locator('#account-indicator button').click();
    await other.press('use-remote');
    await other.status('Synced');
    await other.close();
    await other.visible(offline);
    await other.visible(second);
    await other.visible(remote);
    assert.equal((await read()).revision, resumed.revision);
    assert.ok(!other.calls.some((c) => ['dayfold_seal', 'dayfold_write'].includes(c.name)));
  },
);
