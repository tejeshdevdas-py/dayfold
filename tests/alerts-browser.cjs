'use strict';

// node tests/alerts-browser.cjs
// BROWSER_CHANNEL=chrome selects a locally installed Chrome.
const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { buffer } = require('node:stream/consumers');
const { chromium } = require('playwright');
const appServer = require('../tools/serve.cjs');

const now = new Date('2031-02-14T16:00:00Z'); // 11:00 in New York
const row = (page, title) => page.locator('.row').filter({ hasText: title });
const editor = (page) => page.locator('#task-form');
const settings = (page) => page.locator('#side [data-action=settings]').click();
const close = (page) => page.locator('.modal-head [data-action=close]').click();
const prompts = (page) => page.evaluate(() => window.alertTest.prompts);

// Keep the real application, service worker, clock arithmetic and IndexedDB.
// Stub only browser permission and notification APIs. No OS alerts are sent.
function fakeNotifications() {
  if (location.protocol === 'about:') return;
  const log = { prompts: 0, shown: [] };
  window.alertTest = log;
  window.Notification = class {
    static permission = 'default';
    static async requestPermission() {
      log.prompts++;
      this.permission = 'granted';
      return this.permission;
    }
    constructor(title, options) {
      log.shown.push({ title, options, via: 'window' });
    }
  };
  ServiceWorkerRegistration.prototype.showNotification = async (title, options) => {
    log.shown.push({ title, options, via: 'worker' });
  };
}

async function save(page) {
  await editor(page).locator('[type=submit]').click();
  await editor(page).waitFor({ state: 'hidden' });
}

async function createTask(page, title, time, minutes) {
  await page.locator('.toolbar [data-action=new]').click();
  await page.locator('#task-title').fill(title);
  const reminder = editor(page).locator('[name=reminder]');
  assert.ok(await reminder.isDisabled());
  await editor(page).locator('[name=time]').fill(time);
  assert.ok(await reminder.isEnabled());
  await reminder.selectOption(String(minutes));
  assert.match(await page.locator('#reminder-hint').innerText(), /America\/New_York/);
  await save(page);
  await row(page, title).locator('.reminder-flag').waitFor();
  return row(page, title).getAttribute('data-id');
}

async function editAndExport(page) {
  const title = 'Call Jamie, West Coast';
  const id = await createTask(page, title, '13:00', 60);
  const task = row(page, title);
  const edit = task.locator('[data-action=edit]');
  const time = editor(page).locator('[name=time]');
  const reminder = editor(page).locator('[name=reminder]');
  await edit.click();
  assert.equal(await reminder.inputValue(), '60');
  await time.fill('15:00');
  await reminder.selectOption('15');
  await save(page);
  assert.equal(await prompts(page), 0);

  await page.reload();
  await task.locator('.reminder-flag').waitFor();
  assert.match(await task.innerText(), /3:00 PM/);
  await edit.click();
  assert.equal(await time.inputValue(), '15:00');
  assert.equal(await reminder.inputValue(), '15');
  await close(page);

  await settings(page);
  const exportCalendar = page.locator('#alerts-card [data-action=calendar-export]');
  assert.match(await exportCalendar.innerText(), /\(1\)/);
  const [download] = await Promise.all([page.waitForEvent('download'), exportCalendar.click()]);
  assert.equal(download.suggestedFilename(), 'dayfold-reminders-2031-02-14.ics');
  const calendar = (await buffer(await download.createReadStream())).toString('utf8');
  const lines = calendar.replace(/\r\n /g, '').split('\r\n');
  assert.deepEqual(
    lines.filter((line) => line.startsWith('UID:')),
    ['UID:' + id + '@dayfold.local'],
  );
  for (const field of [
    'DTSTART:20310214T200000Z',
    'SUMMARY:Call Jamie\\, West Coast',
    'ACTION:DISPLAY',
    'TRIGGER:-PT15M',
  ]) {
    assert.ok(lines.includes(field), field);
  }
  await close(page);
  await edit.click();
  await time.fill('');
  assert.ok(await reminder.isDisabled());
  await save(page);
  await page.reload();
  await task.waitFor();
  assert.equal(await task.locator('.reminder-flag').count(), 0);
  await edit.click();
  assert.equal(await time.inputValue(), '');
  assert.equal(await reminder.inputValue(), '');
  assert.ok(await reminder.isDisabled());
  await close(page);
  await settings(page);
  assert.equal(await exportCalendar.count(), 0);
  assert.equal(await prompts(page), 0);
}

async function fallback(page) {
  const title = 'Review the travel schedule';
  await createTask(page, title, '11:15', 15);
  const open = page.locator('#toast.show [data-action=open-reminder]');
  await open.waitFor();
  assert.ok((await page.locator('#toast').innerText()).includes(title));
  await open.click();
  assert.equal(await page.locator('#task-title').inputValue(), title);
  assert.deepEqual(await page.evaluate(() => window.alertTest), { prompts: 0, shown: [] });
}

async function native(page, url) {
  await settings(page);
  assert.equal(await prompts(page), 0);
  await page.locator('#alerts-card [data-action=permit-alerts]').click();
  assert.equal(await prompts(page), 1);
  await close(page);
  const title = 'Start weekly review';
  const id = await createTask(page, title, '11:00', 0);
  await page.waitForFunction(() => window.alertTest.shown.length > 0);
  const shown = await page.evaluate(() => window.alertTest.shown);
  assert.equal(shown.length, 1);
  assert.equal(shown[0].via, 'worker');
  assert.equal(shown[0].title, title);
  assert.equal(shown[0].options.timestamp, now.getTime());
  const target = shown[0].options.data;
  assert.equal(target.id, id);
  assert.equal(target.kind, 'time');
  assert.equal(target.at, now.getTime());
  assert.match(target.source, /^d[a-z0-9-]+$/);
  assert.deepEqual(
    shown[0].options.actions.map((a) => a.action),
    ['snooze', 'complete', 'reschedule'],
  );
  assert.equal(await prompts(page), 1);

  // Simulate the worker's notificationclick handoff to an existing tab.
  const clickNotification = () =>
    page.evaluate((target) => {
      navigator.serviceWorker.dispatchEvent(
        new MessageEvent('message', { data: { type: 'dayfold:task', ...target } }),
      );
    }, target);
  await clickNotification();
  assert.equal(await page.locator('#task-title').inputValue(), title);
  assert.equal(await editor(page).locator('[name=reminder]').inputValue(), '0');
  await close(page);

  // A click during an edit must wait for the user to finish their draft.
  const draft = 'Finish the meeting notes';
  await page.locator('.toolbar [data-action=new]').click();
  await page.locator('#task-title').fill(draft);
  await clickNotification();
  assert.equal(await page.locator('#task-title').inputValue(), draft);
  await editor(page).locator('[type=submit]').click();
  await row(page, draft).waitFor();
  assert.equal(await page.locator('#task-title').inputValue(), title);
  await close(page);

  // Without an existing tab the worker opens a URL containing the task ID.
  const fresh = await page.context().newPage();
  await fresh.clock.setFixedTime(now);
  await fresh.goto(url + '#task=' + id);
  assert.equal(await fresh.locator('#task-title').inputValue(), title);
  assert.equal(new URL(fresh.url()).hash, '');
  assert.equal(await prompts(fresh), 0);
}

async function actions(page, url) {
  await page.evaluate(() => (Notification.permission = 'granted'));
  const task = 'Remember this';
  await createTask(page, task, '11:00', 0);
  await page.waitForFunction(() => window.alertTest.shown.length === 1);
  const target = await page.evaluate(() => window.alertTest.shown[0].options.data);
  const send = (data, action) =>
    page.evaluate(
      ({ data, action }) => {
        navigator.serviceWorker.dispatchEvent(
          new MessageEvent('message', { data: { ...data, action, type: 'dayfold:task' } }),
        );
      },
      { data, action },
    );
  await send({ ...target, source: 'unrelated' }, 'complete');
  assert.equal(await editor(page).count(), 0);
  await send({ ...target, at: 1 }, 'complete');
  assert.equal(await editor(page).count(), 0);
  await send(target, 'snooze');
  await page.locator('[data-action=sc-snooze]').click();
  await page.reload();
  await page.evaluate(() => (Notification.permission = 'granted'));
  await page.clock.setFixedTime(new Date(now.getTime() + 600000));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForFunction(() => window.alertTest.shown.length === 1);
  const snooze = await page.evaluate(() => window.alertTest.shown[0].options.data);
  assert.equal(snooze.kind, 'snooze');
  await send(snooze, 'reschedule');
  await page.locator('[data-action=sc-reschedule]').click();
  assert.equal(await editor(page).locator('[name=when]').inputValue(), 'tomorrow');
  page.once('dialog', (d) => d.accept());
  await close(page);
  await page.goto(
    url + '#remind=' + [snooze.id, snooze.source, snooze.at, snooze.kind, 'complete'].join('.'),
  );
  await page.reload();
  assert.equal(await page.locator('#task-title').inputValue(), task);
  await page.locator('[data-action=sc-complete]').click();
  await page.locator('#side [data-view=logbook]').click();
  await row(page, task).waitFor();
}

async function locationAndSpeech(page) {
  await page.evaluate(() => {
    window.SpeechRecognition = class {
      start() {
        queueMicrotask(() =>
          this.onresult({ results: [[{ transcript: 'Study every Monday and Wednesday at 9am' }]] }),
        );
      }
      abort() {}
    };
    window.mockGeo = { watches: 0 };
    Object.defineProperty(navigator, 'geolocation', {
      value: {
        watchPosition(fn) {
          mockGeo.watches++;
          mockGeo.fn = fn;
          return 8;
        },
        clearWatch() {
          mockGeo.fn = null;
        },
        getCurrentPosition(fn) {
          fn({ coords: { latitude: 0.12345, longitude: 10.12345, accuracy: 10 } });
        },
      },
    });
  });
  await page.locator('.toolbar [data-action=st-capture]').click();
  await page.locator('.sc-voice summary').click();
  await page.locator('[data-action=sc-listen]').click();
  await page.locator('[data-action=st-review]').click();
  assert.equal(await page.locator('#task-title').inputValue(), 'Study');
  assert.equal(await page.locator('[name=recurDay]:checked').count(), 2);
  await page.locator('[name=recurEvery]').fill('2');
  await page.locator('.sc-slots summary').click();
  await page.locator('[data-action=sc-find]').click();
  await page.locator('[data-action=sc-slot]').first().click();
  await page.locator('.sc-place summary').click();
  await page.locator('[name=placeMode]').selectOption('leave');
  await page.locator('[data-action=sc-locate]').click();
  assert.equal(await page.evaluate(() => mockGeo.watches), 0);
  await save(page);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('dayfold.v1')));
  assert.equal(saved.tasks.find((t) => t.title === 'Study').cycle.every, 2);
  assert.ok(!JSON.stringify(saved).includes('10.12345'));
  assert.equal(await page.evaluate(() => mockGeo.watches), 1);
  await page.evaluate(() => {
    mockGeo.fn({ coords: { latitude: 0.12345, longitude: 10.12345, accuracy: 10 } });
    mockGeo.fn({ coords: { latitude: 0.12345, longitude: 10.22345, accuracy: 10 } });
  });
  await page.locator('#toast.show [data-action=open-reminder]').click();
  assert.equal(await page.locator('#task-title').inputValue(), 'Study');
  assert.equal(await page.evaluate(() => mockGeo.fn === null), true);
  assert.equal(
    await page.evaluate(() => localStorage.getItem('dayfold.v1.places.v1').includes('10.12345')),
    false,
  );
}

async function suggestOpening(page) {
  await page.context().setOffline(true);
  await page.evaluate(() => {
    const log = (window.localAI = { checked: 0, created: 0, destroyed: 0, state: 'downloadable' });
    Object.defineProperty(window, 'LanguageModel', {
      configurable: true,
      value: {
        async availability() {
          log.checked++;
          return log.state;
        },
        async create() {
          log.created++;
          return {
            async prompt(text, { signal }) {
              log.input = text;
              if (log.answer === 'waiting') {
                return new Promise((resolve, reject) =>
                  signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
                );
              }
              return log.answer;
            },
            destroy() {
              log.destroyed++;
            },
          };
        },
      },
    });
  });
  const saved = () => page.evaluate(() => localStorage.getItem('dayfold.v1'));
  const before = await saved();
  await page.locator('.toolbar [data-action=new]').click();
  await page.locator('#task-title').fill('Private project name');
  await editor(page).locator('[name=notes]').fill('Private notes');
  const time = editor(page).locator('[name=time]');
  const slots = page.locator('[data-action=sc-slot]');
  const find = page.locator('[data-action=sc-find]');
  const rank = page.locator('[data-action=sc-rank]');
  const result = page.locator('#sc-model-status');
  await page.locator('.sc-slots summary').click();
  await find.click();
  assert.equal(await slots.count(), 4);
  assert.equal(await page.evaluate(() => localAI.checked), 0);
  await rank.click();
  assert.match(await result.innerText(), /No on-device suggestion/);
  assert.equal(await page.evaluate(() => localAI.created), 0);
  assert.equal(await slots.count(), 4);
  await page.evaluate(() => Object.assign(localAI, { state: 'available', answer: '<img src=x>' }));
  await rank.click();
  assert.match(await result.innerText(), /No on-device suggestion/);
  assert.equal(await page.locator('#sc-openings img').count(), 0);
  await page.evaluate(() => (localAI.answer = '2'));
  await rank.click();
  const pick = slots.nth(1);
  assert.equal(await pick.getAttribute('aria-describedby'), 'sc-model-status');
  assert.ok((await result.innerText()).includes(await pick.innerText()));
  const log = await page.evaluate(() => localAI);
  assert.ok(!log.input.includes('Private'));
  assert.equal(log.destroyed, 2);
  assert.equal(await time.inputValue(), '');
  assert.equal(await saved(), before);
  const expected = await pick.getAttribute('data-time');
  await pick.click();
  assert.equal(await time.inputValue(), expected);
  assert.equal(await saved(), before, 'selecting the suggestion only edits the draft');

  await page.evaluate(() => (localAI.answer = 'waiting'));
  await find.click();
  await rank.click();
  await page.waitForFunction(() => localAI.created === 3);
  await editor(page).locator('[name=scWeekdays]').uncheck();
  await page.waitForFunction(() => localAI.destroyed === 3);
  assert.equal(await slots.count(), 0, 'changing the search cancels a stale suggestion');
  assert.equal(await time.inputValue(), expected);

  await page.evaluate(() => delete window.LanguageModel);
  await find.click();
  assert.equal(await rank.count(), 0);
  assert.ok(await slots.first().isEnabled());
  const manual = await slots.first().getAttribute('data-day');
  await slots.first().click();
  await save(page);
  const item = JSON.parse(await saved()).tasks.find((task) => task.title === 'Private project name');
  assert.equal(item.when, manual);
  assert.equal(item.notes, 'Private notes');
}

async function pushDelivery(page) {
  const worker = page
    .context()
    .serviceWorkers()
    .find((item) => item.url().endsWith('/sw.js'));
  assert.ok(worker, 'Dayfold service worker');
  const at = now.getTime();
  await worker.evaluate((time) => {
    Date.now = () => time;
    self.Notification = { permission: 'granted' };
    self.alertTest = { subscribed: true, shown: [] };
    self.registration.pushManager.getSubscription = async () => (self.alertTest.subscribed ? {} : null);
    self.registration.showNotification = async (title, options) => {
      self.alertTest.shown.push({ title, options });
    };
  }, at);
  const push = (id, subscribed = true) =>
    worker.evaluate(
      async ({ id, at, subscribed }) => {
        self.alertTest.subscribed = subscribed;
        const event = new PushEvent('push', { data: JSON.stringify({ id, title: id, at }) });
        // Synthetic events do not have a browser-managed service worker lifetime.
        let done;
        event.waitUntil = (promise) => (done = promise);
        self.dispatchEvent(event);
        await done;
        return self.alertTest.shown;
      },
      { id, at, subscribed },
    );

  await page.evaluate(async () => {
    Notification.permission = 'granted';
    const scheduler = DayReminders.create({ background: () => true });
    window.alertTest.scheduler = scheduler;
    const tasks = ['push-first', 'fallback-first'].map((id) => ({
      id,
      title: id,
      when: '2031-02-14',
      time: '11:00',
      timeZone: 'America/New_York',
      reminder: 0,
    }));
    await scheduler.update({ tasks });
  });
  assert.equal((await page.evaluate(() => window.alertTest.shown)).length, 0);
  assert.equal((await push('push-first')).length, 1);
  await page.clock.setFixedTime(new Date(at + 90_000));
  const local = await page.evaluate(async () => {
    await window.alertTest.scheduler.check();
    window.alertTest.scheduler.stop();
    return window.alertTest.shown;
  });
  assert.deepEqual(
    local.map((alert) => alert.title),
    ['fallback-first'],
  );
  const shown = await push('fallback-first');
  assert.equal(shown.length, 2, 'both valid pushes show notifications');
  assert.equal(shown[1].options.tag, local[0].options.tag, 'a late push replaces the fallback');
  assert.equal(shown[1].options.renotify, false);
  assert.equal((await push('signed-out', false)).length, 2);

  // No planner window participates in this delivery.
  await page.close();
  assert.equal((await push('closed')).at(-1).title, 'closed');
}

test('Dayfold reminder UI in Chromium', async (t) => {
  const server = appServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined });
  t.after(() => browser.close());

  async function run(name, scenario) {
    await t.test(name, async (t) => {
      const context = await browser.newContext({ timezoneId: 'America/New_York' });
      t.after(() => context.close());
      context.setDefaultTimeout(10_000);
      const errors = [];
      context.on('weberror', (event) => errors.push(event.error().message));
      t.after(() => assert.deepEqual(errors, [], 'Browser errors'));
      await context.addInitScript(fakeNotifications);
      const page = await context.newPage();
      await page.clock.setFixedTime(now);
      await page.goto(url);
      await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated');
      await page.locator('.toolbar [data-action=new]').waitFor();
      assert.equal(await prompts(page), 0, 'Do not ask for permission at startup');
      await scenario(page, url);
    });
  }
  await run('edit alerts, reload, download calendar and clear time', editAndExport);
  await run('in-app reminders open the correct task without prompting', fallback);
  await run('opt-in notifications and both worker click routes', native);
  await run('scoped notification actions, snooze persistence and stale click rejection', actions);
  await run(
    'dictation, custom intervals, free slots and device-only location reminders',
    locationAndSpeech,
  );
  await run('worker and open-tab fallback share receipts, including closed-tab push', pushDelivery);
  await run('on-device time suggestions stay optional and require review offline', suggestOpening);
});
