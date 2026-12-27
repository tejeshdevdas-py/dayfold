'use strict';
// Provider endpoints are intercepted inside a fresh browser context. Never
// open an external sign-in page or use live calendar data during this test.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { once } = require('node:events');
const { chromium } = require('playwright');
const serve = require('../tools/serve.cjs');
const database = require('./database.cjs');
test('calendar authorization, linked event review and shared editing in Chromium', async (t) => {
  const server = serve();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined });
  t.after(() => browser.close());
  const context = await browser.newContext({
    serviceWorkers: 'block',
    viewport: { width: 1280, height: 790 },
  });
  const db = await database();
  t.after(() => db.close());
  const uid = 'a0000000-0000-4000-8000-000000000001';
  await db.query('insert into auth.users(id) values ($1)', [uid]);
  await db.exec('set role authenticated');
  await db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub: uid })]);
  const errors = [];
  context.on('weberror', (e) => errors.push(e.error().message));
  context.on('console', (m) => {
    if (m.text().includes('Content Security Policy')) errors.push(m.text());
  });
  const page = await context.newPage();
  page.setDefaultTimeout(7500);
  page.on('dialog', (d) => d.accept());
  await page.exposeFunction('rpc', async (name, args) => {
    assert.equal(name, 'dayfold_shared');
    return (
      await db.query('select public.dayfold_shared($1,$2,$3,$4) as result', [
        args.operation,
        args.project_id,
        args.expected_revision,
        JSON.stringify(args.payload),
      ])
    ).rows[0].result;
  });
  await page.addInitScript((id) => {
    let cn;
    Object.defineProperty(window, 'DayConnections', {
      get: () => cn,
      set: (value) => {
        cn = {
          create(ctx) {
            return value.create({
              ...ctx,
              rpc: window.rpc,
              cloud: { current: () => ({ userId: id, email: 'member@example.test' }) },
            });
          },
        };
      },
    });
  }, uid);
  let challenge,
    patches = 0,
    created = 0;
  const event = {
    id: 'google-event',
    summary: 'Imported <event>',
    etag: '"v1"',
    organizer: { self: true },
    start: { date: '2030-01-03' },
    end: { date: '2030-01-04' },
  };
  await context.route('**/*', async (route) => {
    const req = route.request(),
      url = new URL(req.url());
    if (url.origin === origin) return route.continue();
    const reply = (json) => route.fulfill({ json, headers: { 'Access-Control-Allow-Origin': origin } });
    if (url.hostname === 'accounts.google.com' && url.pathname === '/gsi/client')
      return route.fulfill({
        contentType: 'text/javascript',
        body: "window.google={accounts:{oauth2:{hasGrantedAllScopes:()=>true,initTokenClient:({callback})=>({requestAccessToken:()=>callback({access_token:'test-google-token',expires_in:3600})})}}}",
      });
    if (url.hostname === 'login.microsoftonline.com') {
      if (url.pathname.endsWith('/authorize')) {
        challenge = url.searchParams.get('code_challenge');
        const redirect = url.searchParams.get('redirect_uri');
        assert.equal(redirect, origin + '/calendar-auth.html');
        return route.fulfill({
          status: 302,
          headers: { location: redirect + '#code=fixture&state=' + url.searchParams.get('state') },
        });
      }
      const body = new URLSearchParams(req.postData());
      assert.equal(createHash('sha256').update(body.get('code_verifier')).digest('base64url'), challenge);
      return reply({ access_token: 'test-outlook-token', expires_in: 3600 });
    }
    if (url.hostname === 'www.googleapis.com') {
      assert.equal(req.headers().authorization, 'Bearer test-google-token');
      if (url.pathname.endsWith('/primary')) return reply({ id: 'google@example.test' });
      if (url.pathname.endsWith('/events')) return reply({ items: [event] });
      if (req.method() === 'PATCH') {
        assert.equal(req.headers()['if-match'], event.etag);
        patches++;
        Object.assign(event, req.postDataJSON());
      }
      return reply(event);
    }
    if (url.hostname === 'graph.microsoft.com') {
      assert.equal(req.headers().authorization, 'Bearer test-outlook-token');
      if (url.pathname.endsWith('/calendar'))
        return reply({ id: 'calendar', owner: { address: 'outlook@example.test' } });
      if (req.method() === 'POST') {
        created++;
        const body = req.postDataJSON();
        assert.equal(body.subject, event.summary);
        assert.equal(body.attendees, undefined);
        return reply({ ...body, id: 'ms-event', '@odata.etag': '"v1"' });
      }
      return reply({ value: [] });
    }
    errors.push('Unknown provider');
    await route.abort();
  });
  const click = (name) =>
    page
      .locator('[data-action="cn-' + name + '"]')
      .first()
      .click();
  const submit = () => page.locator('.cn-body button[type=submit]').click();
  const connect = async (kind) => {
    await page.locator('[data-key="' + kind + '"]').click();
    await page
      .locator('input[name=client]')
      .fill(kind === 'google' ? '123-example.apps.googleusercontent.com' : uid);
    const [popup] = await Promise.all([page.waitForEvent('popup'), submit()]);
    if (kind === 'google') await popup.getByRole('button', { name: 'Continue with Google' }).click();
    await page
      .getByText(kind + '@example.test', { exact: false })
      .first()
      .waitFor();
  };
  await page.goto(origin);
  await page.locator('#side [data-action=settings]').click();
  await page.locator('[data-action=connections]').click();
  await page.setViewportSize({ width: 385, height: 790 });
  await connect('google');
  await click('import');
  await click('compare');
  await click('push');
  await page.locator('[data-action=cn-compare]').waitFor();
  assert.equal(patches, 1);
  event.summary = 'New calendar title';
  await click('compare');
  await click('pull');
  await page.getByText(event.summary, { exact: true }).waitFor();
  await click('disconnect');
  await connect('outlook');
  await submit();
  await page.locator('[data-action=cn-compare]').waitFor();
  assert.equal(created, 1);
  assert.equal(await page.evaluate(() => JSON.stringify(localStorage).includes('-token')), false);
  await click('disconnect');
  await click('boards');
  await click('create');
  await page.locator('input[name=title]').fill('Shared roadmap');
  await submit();
  await click('edit');
  await page.locator('input[name=title]').fill('Write docs');
  await submit();
  await click('toggle');
  await page.getByText('1 of 1 done', { exact: false }).waitFor();
  assert.equal(await page.locator('dialog').evaluate((el) => el.scrollWidth <= el.clientWidth), true);
  assert.deepEqual(errors, []);
});
