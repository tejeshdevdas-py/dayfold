'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

const origin = 'https://dayfold.test';
const project = { url: 'https://realtime.test', publishableKey: 'fixture-key' };
const id = 'a4d70408-48f4-4c5c-ba08-dece5310a751';

async function fixture(t) {
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined });
  t.after(() => browser.close());
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const errors = [];
  context.on('weberror', (event) => errors.push(event.error().message));
  await context.route('**/*', (route) => {
    const url = route.request().url();
    if (url === origin + '/')
      return route.fulfill({ contentType: 'text/html', body: '<script src="/live.js"></script>' });
    for (const asset of ['live.js', 'vendor/realtime.js']) {
      if (url === origin + '/' + asset)
        return route.fulfill({ path: path.join(__dirname, '..', asset) });
    }
    errors.push('Unexpected request ' + url);
    return route.abort();
  });
  async function createPage() {
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    await page.clock.install({ time: new Date('2031-02-14T16:00:00Z') });
    await page.clock.pauseAt(new Date('2031-02-14T16:01:00Z'));
    await page.goto(origin);
    return page;
  }
  return { context, createPage, errors };
}

// Only the Phoenix server is simulated. DayLive loads the same bundled
// RealtimeClient as the installed app and must use its real wire protocol.
test(
  'live revisions use an authenticated owner channel, coalesce and stop on close',
  { timeout: 15000 },
  async (t) => {
    const { context, createPage, errors } = await fixture(t);
    const other = 'bdad6319-5223-4605-a7ae-9767b7da8242';

    const join = Promise.withResolvers();
    const closed = Promise.withResolvers();
    let sockets = 0;
    await context.routeWebSocket(/^wss?:/, (socket) => {
      sockets++;
      socket.onClose(() => closed.resolve());
      socket.onMessage((data) => {
        const frame = JSON.parse(data);
        if (frame[3] === 'phx_join') join.resolve({ socket, frame });
      });
    });

    const page = await createPage();
    await page.evaluate(
      ({ project, id }) => {
        window.observed = { connected: [], revisions: [] };
        window.watch = DayLive.watch({
          project,
          id,
          token: async () => 'fixture-token',
          connected: (value) => observed.connected.push(value),
          change: (value) => observed.revisions.push(value),
        });
      },
      { project, id },
    );
    const snapshot = () => page.evaluate(() => window.observed);
    const { socket, frame } = await join.promise;
    const endpoint = new URL(socket.url());
    assert.equal(endpoint.origin + endpoint.pathname, 'wss://realtime.test/realtime/v1/websocket');
    assert.equal(endpoint.searchParams.get('apikey'), project.publishableKey);
    assert.equal(endpoint.searchParams.get('vsn'), '2.0.0');
    const [joinRef, ref, topic, , payload] = frame;
    assert.equal(topic, 'realtime:planner-' + id);
    assert.equal(payload.access_token, 'fixture-token');
    const filter = {
      event: '*',
      schema: 'public',
      table: 'dayfold_changes',
      filter: 'owner_id=eq.' + id,
    };
    assert.deepEqual(payload.config.postgres_changes, [filter]);
    assert.deepEqual((await snapshot()).connected, []);
    const response = { postgres_changes: [{ ...filter, id: 41 }] };
    socket.send(JSON.stringify([joinRef, ref, topic, 'phx_reply', { status: 'ok', response }]));
    await page.waitForFunction(() => window.observed.connected.length);
    assert.deepEqual((await snapshot()).connected, [true]);

    function revision(owner_id, revision) {
      const data = {
        type: 'UPDATE',
        schema: 'public',
        table: 'dayfold_changes',
        columns: [
          { name: 'owner_id', type: 'uuid' },
          { name: 'revision', type: 'int8' },
        ],
        record: { owner_id, revision },
        old_record: { owner_id },
      };
      socket.send(JSON.stringify([null, null, topic, 'postgres_changes', { ids: [41], data }]));
    }
    revision(id, 3);
    revision(id, 5);
    revision(id, 4);
    revision(other, 900);
    await page.clock.runFor(100);
    assert.deepEqual((await snapshot()).revisions, []);
    await page.clock.runFor(100);
    assert.deepEqual((await snapshot()).revisions, [5]);
    revision(id, 5);
    revision(other, 901);
    await page.clock.runFor(250);
    assert.deepEqual((await snapshot()).revisions, [5]);
    revision(id, 6);
    await page.clock.runFor(250);
    assert.deepEqual((await snapshot()).revisions, [5, 6]);

    revision(id, 7);
    await page.clock.runFor(40);
    await page.evaluate(() => window.watch.close());
    await page.clock.runFor(5000);
    await closed.promise;
    assert.deepEqual(await snapshot(), { connected: [true], revisions: [5, 6] });
    assert.equal(sockets, 1);
    assert.deepEqual(errors, []);
  },
);

test('startup retries a missing bundle and temporary auth failures with capped backoff', { timeout: 15000 }, async (t) => {
  const { createPage, context, errors } = await fixture(t);
  let loads = 0, sockets = 0;
  await context.route('**/vendor/realtime.js', (route) => ++loads === 1 ? route.abort() : route.fallback());
  const joined = Promise.withResolvers();
  await context.routeWebSocket(/^wss?:/, (socket) => {
    sockets++;
    socket.onMessage((data) => {
      const frame = JSON.parse(data);
      if (frame[3] === 'phx_join') joined.resolve(frame[4].access_token);
    });
  });
  const page = await createPage();
  await page.evaluate(({ project, id }) => {
    window.attempts = 0;
    window.failed = 0;
    window.watch = DayLive.watch({
      project, id,
      token: async () => {
        attempts++;
        if (attempts === 1) throw new Error('Temporary session failure');
        return attempts < 7 ? null : 'recovered-session';
      },
      connected: (online) => { if (!online) failed++; },
      change: () => {},
    });
  }, { project, id });
  await page.waitForFunction(() => window.failed === 1);
  assert.equal(loads, 1);
  for (const [before, delay] of [1000, 2000, 4000, 8000, 16000, 30000, 30000].entries()) {
    await page.clock.runFor(delay - 1);
    assert.equal(await page.evaluate(() => window.attempts), before);
    assert.equal(sockets, 0);
    await page.clock.runFor(1);
    await page.waitForFunction((count) => window.attempts >= count, before + 1);
  }
  assert.equal(await joined.promise, 'recovered-session');
  await page.clock.runFor(5000);
  assert.equal(sockets, 1);
  assert.equal(loads, 2);
  await page.evaluate(() => window.watch.close());
  assert.deepEqual(errors, []);
});

test('closing a watch cancels startup retries before the next account signs in', { timeout: 15000 }, async (t) => {
  const { createPage, context, errors } = await fixture(t);
  let loads = 0, sockets = 0;
  await context.route('**/vendor/realtime.js', (route) => { loads++; return route.abort(); });
  await context.routeWebSocket(/^wss?:/, () => { sockets++; });
  const page = await createPage();
  await page.evaluate(({ project, id }) => {
    window.events = [];
    window.watch = DayLive.watch({
      project, id,
      token: async () => 'obsolete-session',
      connected: (online) => events.push(online),
      change: () => {},
    });
  }, { project, id });
  await page.waitForFunction(() => window.events.length);
  await page.evaluate(() => window.watch.close());
  await page.clock.runFor(60000);
  assert.deepEqual(await page.evaluate(() => window.events), [false]);
  assert.equal(loads, 1);
  assert.equal(sockets, 0);
  assert.deepEqual(errors, []);
});
