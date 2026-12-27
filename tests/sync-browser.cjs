'use strict';

// Real IndexedDB and Web Locks, with a private test origin and no network.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium, firefox, webkit } = require('playwright');

const engine = process.env.BROWSER || 'chromium';
test('sync checkpoints survive reload and isolate accounts in ' + engine, async (t) => {
  const browser = await { chromium, firefox, webkit }[engine].launch({
    headless: true,
    channel: engine === 'chromium' ? process.env.BROWSER_CHANNEL || undefined : undefined,
  });
  t.after(() => browser.close());
  const ctx = await browser.newContext();
  await ctx.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  const errors = [];
  ctx.on('weberror', (event) => errors.push(event.error().message));
  const page = await ctx.newPage();
  async function load() {
    await page.goto('https://dayfold.test/');
    for (const file of ['model.js', 'sync.js']) {
      await page.addScriptTag({ path: path.join(__dirname, '..', file) });
    }
    await page.evaluate(() => {
      window.make = (key) =>
        DaySync.create({
          key,
          validate: DayModel.validate,
          pollMs: 0,
          read: () => JSON.parse(localStorage.getItem(key)),
          apply(next) {
            localStorage.setItem(key, JSON.stringify(next));
            return true;
          },
          fetchRemote() {
            if (window.offline) throw new Error('test outage');
            return JSON.parse(localStorage.getItem('cloud:' + key)) || { revision: 0, planner: null };
          },
          writeRemote(revision, planner) {
            localStorage.setItem('cloud:' + key, JSON.stringify({ revision: revision + 1, planner }));
            return { ok: true, revision: revision + 1 };
          },
        });
    });
  }
  await load();
  const states = await page.evaluate(async () => {
    const result = [];
    for (const key of ['first', 'second']) {
      const sync = make(key);
      result.push((await sync.start()).state);
      const planner = DayModel.validate({ version: 1, projects: [], tasks: [] });
      localStorage.setItem(key, JSON.stringify(planner));
      result.push((await sync.resolve('local')).state);
      if (key === 'first') {
        window.offline = true;
        planner.tasks.push(DayModel.task({ title: 'After closing the tab' }));
        localStorage.setItem(key, JSON.stringify(planner));
        result.push((await sync.mark()).state);
        window.offline = false;
      }
      sync.stop();
    }
    return result;
  });
  assert.deepEqual(states, ['consent', 'synced', 'offline', 'consent', 'synced']);
  await load();
  const result = await page.evaluate(async () => {
    window.offline = true;
    const first = make('first');
    await first.start();
    const backup = await first.backup();
    window.offline = false;
    const synced = await first.run();
    first.stop();
    await DaySync.forget('first');
    const other = make('second');
    const retained = await other.start();
    other.stop();
    const cleared = await first.start();
    first.stop();
    return {
      title: backup.tasks[0].title,
      cloud: JSON.parse(localStorage.getItem('cloud:first')).planner.tasks[0].title,
      states: [synced.state, retained.state, cleared.state],
    };
  });
  assert.equal(result.title, 'After closing the tab');
  assert.equal(result.cloud, result.title);
  assert.deepEqual(result.states, ['synced', 'synced', 'consent']);
  assert.deepEqual(errors, []);
});
