'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const model = require('../model.js');
const reminders = require('../reminders.js');

const source = (name) => readFileSync(join(__dirname, '..', name), 'utf8');
const scope = 'https://example.test/people/dayfold/';
const minute = 60_000;
const at = Date.parse('2025-03-08T14:00:00Z');
const timed = {
  id: 'walk',
  title: 'Walk the dog',
  when: '2025-03-08',
  time: '09:00',
  reminder: 0,
  timeZone: 'America/New_York',
};
const planner = (...tasks) => ({ version: 1, settings: {}, projects: [], tasks });

test('old tasks have no reminder and every valid lead time round-trips through JSON', () => {
  const [legacy] = model.validate(planner({ id: 'old', title: 'Legacy' })).tasks;
  assert.equal(legacy.reminder, null);
  assert.equal(legacy.timeZone, '');
  assert.ok(model.isTimeZone(reminders.zone()));
  for (const reminder of [0, 5, 10, 15, 30, 60, 120, 1440]) {
    const saved = planner(model.task({ ...timed, reminder }));
    const restored = model.validate(JSON.parse(JSON.stringify(saved)));
    assert.deepEqual(restored, saved);
    assert.deepEqual(reminders.plan(restored), [
      { id: timed.id, title: timed.title, at: at - reminder * minute },
    ]);
  }
});

test('the editor can disable reminders by clearing the date, reminder or time', () => {
  for (const edit of [
    { when: 'inbox' },
    { when: 'anytime' },
    { when: 'someday' },
    { time: '' },
    { reminder: null },
  ]) {
    const task = model.task({ ...timed, ...edit });
    assert.equal(task.reminder, null);
    assert.equal(task.timeZone, '');
    assert.deepEqual(reminders.plan(planner(task)), []);
  }
});

test('imports reject invalid reminder fields and inconsistent schedules', () => {
  for (const bad of [
    { when: 'inbox' },
    { time: '' },
    { timeZone: '' },
    { timeZone: undefined },
    { timeZone: 'Nowhere/MadeUp' },
    { timeZone: '+04:00' },
    { timeZone: 0 },
    { reminder: '0' },
    { reminder: 6 },
    { reminder: -1 },
    { reminder: 1.5 },
    { reminder: false },
    { reminder: null },
    { reminder: undefined },
  ])
    assert.throws(() => model.validate(planner({ ...timed, ...bad })), TypeError);
});

test('wall times use local DST rules and support fractional offsets and skipped dates', () => {
  const cases = [
    ['2025-03-09', '01:59', 'America/New_York', '2025-03-09T06:59:00Z'],
    ['2025-03-09', '02:30', 'America/New_York', '2025-03-09T07:30:00Z'],
    ['2025-03-09', '03:01', 'America/New_York', '2025-03-09T07:01:00Z'],
    ['2025-11-02', '01:30', 'America/New_York', '2025-11-02T06:30:00Z'],
    ['2025-11-02', '00:30', 'America/New_York', '2025-11-02T04:30:00Z'],
    ['2025-10-05', '02:10', 'Australia/Lord_Howe', '2025-10-04T15:40:00Z'],
    ['2011-12-30', '12:00', 'Pacific/Apia', '2011-12-30T22:00:00Z'],
    ['2025-07-12', '00:00', 'Asia/Kathmandu', '2025-07-11T18:15:00Z'],
    ['0001-01-01', '00:00', 'UTC', '0001-01-01T00:00:00Z'],
  ];
  for (const [when, time, zone, expected] of cases) {
    assert.equal(reminders.epoch(when, time, zone), Date.parse(expected), [when, time, zone].join(' '));
  }
  assert.throws(() => reminders.epoch('2026-02-29', '09:00', 'UTC'), TypeError);
  assert.throws(() => reminders.epoch('2026-02-28', '24:00', 'UTC'), TypeError);
});

test('recurrences keep local time and reminder lead through DST, excluding completed tasks', () => {
  const task = model.task({ ...timed, repeat: 'daily', reminder: 30 });
  const state = model.toggle(planner(task), task.id, task.when);
  const next = state.tasks[1];
  assert.equal(next.timeZone, task.timeZone);
  assert.equal(next.reminder, 30);
  assert.deepEqual(reminders.plan(state), [
    { id: next.id, title: next.title, at: Date.parse('2025-03-09T12:30:00Z') },
  ]);
});

test('plan only includes active nonsample reminders in order', () => {
  const state = planner(
    timed,
    { ...timed, id: 'deleted', deleted: timed.when },
    { ...timed, id: 'example', sample: true },
    { ...timed, id: 'done', completed: timed.when },
    { ...timed, id: 'early', reminder: 120 },
  );
  assert.deepEqual(
    reminders.plan(state).map((item) => item.id),
    ['early', 'walk'],
  );
});

// Use an isolated clock per test. This also exercises the actual deferred
// scripts without depending on the machine's time zone or waiting for timers.
function runtime(worker = false) {
  const events = {},
    shown = [],
    opened = [],
    timers = new Map();
  let now = at;
  const scopeEvents = {
    addEventListener(type, cb) {
      events[type] = cb;
    },
    removeEventListener(type) {
      delete events[type];
    },
  };
  const registration = {
    scope,
    active: true,
    pushManager: {
      async getSubscription() {
        return {};
      },
    },
    async showNotification(title, options) {
      shown.push({ title, options });
    },
  };
  const env = {
    ...scopeEvents,
    URL,
    registration,
    document: { ...scopeEvents, hidden: false },
    location: new URL(worker ? 'sw.js' : 'index.html', scope),
    Notification: { permission: worker ? 'granted' : 'default' },
    navigator: {
      serviceWorker: {
        ...scopeEvents,
        async getRegistration() {
          return registration;
        },
      },
    },
    clients: {
      async matchAll() {
        return [];
      },
      async openWindow(url) {
        opened.push(url);
      },
    },
    Date: class Clock extends Date {
      static now() {
        return now;
      }
    },
    setTimeout(cb, delay) {
      timers.set(cb, delay);
      return cb;
    },
    clearTimeout(cb) {
      timers.delete(cb);
    },
  };
  env.self = env;
  if (!worker) env.DayModel = model;
  runInNewContext(source('reminders.js'), env);
  if (worker) runInNewContext(source('push.js'), env);
  function dispatch(type, data) {
    let response;
    events[type]({
      ...data,
      waitUntil(promise) {
        response = promise;
      },
    });
    return response;
  }
  return {
    env,
    opened,
    shown,
    events,
    dispatch,
    timers,
    setNow: (value) => {
      now = value;
    },
  };
}

test('foreground delivery rechecks after sleep, deduplicates, and cancels changed tasks', async () => {
  const { env, events, timers, setNow } = runtime();
  const calls = [];
  const scheduler = env.DayReminders.create({ onDue: (item) => calls.push(item.id) });
  setNow(at - 10 * minute);
  await scheduler.update(planner(timed));
  assert.equal(timers.size, 1);
  assert.deepEqual(calls, []);
  setNow(at + 5 * minute);
  await events.pageshow();
  await scheduler.update(planner(timed));
  await scheduler.check();
  assert.deepEqual(calls, ['walk']);
  await scheduler.update(planner({ ...timed, reminder: 30 }));
  assert.equal(calls.length, 1);
  const pending = scheduler.update(planner({ ...timed, id: 'cancelled' }));
  await scheduler.update(null);
  await pending;
  assert.equal(calls.length, 1);
  await scheduler.update(planner({ ...timed, time: '10:00' }));
  setNow(at + 60 * minute);
  await scheduler.check();
  assert.deepEqual(calls, ['walk', 'walk']);
  scheduler.stop();
  assert.equal(timers.size, 0);
  assert.equal(Object.keys(events).length, 0);
});

test('permission selects native delivery, hidden fallback waits for visibility, and clicks select the task', async () => {
  const { env, shown, opened, events } = runtime();
  const fallback = [];
  const scheduler = env.DayReminders.create({
    onDue: (t) => fallback.push(t.id),
    onOpen: (id) => opened.push(id),
  });
  env.document.hidden = true;
  await scheduler.update(planner(timed));
  assert.deepEqual(fallback, []);
  env.document.hidden = false;
  await events.visibilitychange();
  assert.deepEqual(fallback, ['walk']);
  env.Notification.permission = 'granted';
  await scheduler.update(planner({ ...timed, id: 'second' }));
  assert.equal(shown[0].title, timed.title);
  assert.equal(shown[0].options.data.id, 'second');
  assert.equal(shown[0].options.icon, scope + 'icon-192.png');
  events.message({ data: { type: 'dayfold:task', id: 'second' } });
  events.message({ data: { type: 'dayfold:task', id: '../../invalid' } });
  assert.deepEqual(opened, ['second']);
  env.registration.showNotification = async () => {
    throw new Error('Unsupported');
  };
  await scheduler.update(planner({ ...timed, id: 'third' }));
  assert.deepEqual(fallback, ['walk', 'third']);
  scheduler.stop();
});

test('a synced tab waits for push, falls back once and reacts immediately to going offline', async () => {
  const { env, shown, events, timers, setNow } = runtime();
  env.Notification.permission = 'granted';
  const scheduler = env.DayReminders.create({ background: () => true });
  await scheduler.update(planner(timed));
  assert.equal(shown.length, 0);
  assert.deepEqual([...timers.values()], [minute]);
  setNow(at + minute);
  await scheduler.check();
  assert.equal(shown.length, 0);
  assert.deepEqual([...timers.values()], [30_000]);
  setNow(at + 90_000);
  await scheduler.check();
  await scheduler.update(planner(timed));
  assert.equal(shown.length, 1);
  assert.equal(shown[0].options.renotify, false);

  setNow(at);
  await scheduler.update(planner({ ...timed, id: 'offline' }));
  assert.equal(shown.length, 1);
  env.navigator.onLine = false;
  await events.offline();
  assert.equal(shown[1].options.data.id, 'offline');
  assert.equal(timers.size, 0);
  scheduler.stop();
  assert.equal(Object.keys(events).length, 0);
});

test('push validates payloads, permission and subscription before displaying any details', async () => {
  const { env, shown, dispatch } = runtime(true);
  const push = (item) => dispatch('push', { data: { json: () => item } });
  const event = { id: timed.id, title: timed.title, at };
  for (const bad of [
    null,
    {},
    { ...event, at: 'invalid' },
    { ...event, at: Number.MAX_SAFE_INTEGER },
    { ...event, title: '' },
    { ...event, title: 'a'.repeat(501) },
    { ...event, id: '../foo' },
  ])
    await push(bad);
  await dispatch('push', {
    data: {
      json: () => {
        throw new Error('Invalid JSON');
      },
    },
  });
  env.Notification.permission = 'denied';
  await push(event);
  env.Notification.permission = 'granted';
  env.registration.pushManager.getSubscription = async () => null;
  await push({ ...event, id: 'signed-out' });
  await push({ ...event, at: at - 16 * minute });
  assert.equal(shown.length, 0);
});

test('each push shows a visible replacement, even after an open-tab receipt', async () => {
  const { env, shown, dispatch } = runtime(true);
  const event = { id: timed.id, title: timed.title, at };
  const push = () => dispatch('push', { data: { json: () => event } });
  assert.equal(await env.DayReminders.claim(event), true);
  await Promise.all([push(), push()]);
  assert.equal(shown.length, 2);
  for (const { title, options } of shown) {
    assert.equal(title, event.title);
    assert.equal(options.tag, reminders.options(event).tag);
    assert.equal(options.renotify, false);
  }
});

test('push tolerates small clock drift and describes old or clock-mismatched reminders privately', async () => {
  const { shown, dispatch, setNow } = runtime(true);
  const event = { id: timed.id, title: timed.title, at };
  const push = () => dispatch('push', { data: { json: () => event } });
  assert.equal(reminders.due(event, at - 1), false, 'local timers still respect the exact time');
  setNow(at - minute);
  await push();
  setNow(at + 15 * minute);
  await push();
  assert.deepEqual(
    shown.map((alert) => alert.title),
    [timed.title, timed.title],
  );
  setNow(at + 15 * minute + 1);
  await push();
  setNow(at - minute - 1);
  await push();
  assert.match(shown[2].options.body, /late/);
  assert.match(shown[3].options.body, /clock/);
  for (const alert of shown.slice(2)) {
    assert.equal(alert.title, 'Dayfold reminder');
    assert.equal(JSON.stringify(alert).includes(timed.title), false);
    assert.equal(alert.options.timestamp, undefined);
    assert.equal(alert.options.data.id, event.id);
  }
});

test('a failed push notification leaves the foreground fallback available', async () => {
  const { env, dispatch } = runtime(true);
  const event = { id: timed.id, title: timed.title, at };
  env.registration.showNotification = async () => {
    throw new Error('Unavailable');
  };
  await assert.rejects(dispatch('push', { data: { json: () => event } }), /Unavailable/);
  assert.equal(await env.DayReminders.claim(event), true);
});

test('notification clicks open the scoped planner or focus an existing planner tab', async () => {
  const { env, opened, dispatch } = runtime(true);
  const click = (id) => dispatch('notificationclick', { notification: { data: { id }, close() {} } });
  await click('../../elsewhere');
  assert.equal(opened.length, 0);
  await click(timed.id);
  assert.deepEqual(opened, [scope + '#task=walk']);
  env.clients.matchAll = async () => [
    {
      url: scope + 'other.html',
      focus() {
        throw new Error('Wrong client');
      },
    },
    {
      url: scope + 'index.html#other',
      async focus() {
        opened.push('focused');
      },
      postMessage(data) {
        opened.push(data.type, data.id);
      },
    },
  ];
  await click(timed.id);
  assert.deepEqual(opened.slice(1), ['focused', 'dayfold:task', timed.id]);
});

test('worker routes native actions with an opaque subscription ID and limits visible buttons', async () => {
  const { env, opened, shown, dispatch } = runtime(true);
  const endpoint = 'https://example.test/secret-endpoint';
  env.TextEncoder = TextEncoder;
  env.crypto = globalThis.crypto;
  env.Notification.maxActions = 2;
  env.registration.pushManager.getSubscription = async () => ({ endpoint });
  await dispatch('push', { data: { json: () => ({ id: timed.id, title: timed.title, at }) } });
  const { options } = shown[0];
  assert.equal(options.actions.length, 2);
  assert.equal(JSON.stringify(options).includes('secret-endpoint'), false);
  const click = (action) =>
    dispatch('notificationclick', { action, notification: { data: options.data, close() {} } });
  await click('snooze');
  const source = await reminders.pushSource(endpoint);
  assert.deepEqual(reminders.fromHash(new URL(opened[0]).hash), {
    id: timed.id,
    at,
    source,
    kind: 'time',
    action: 'snooze',
  });
  await click('delete');
  assert.equal(opened.length, 1);
  env.clients.matchAll = async () => [
    { url: scope, focus: () => {}, postMessage: (data) => opened.push(data) },
  ];
  await click('complete');
  assert.equal(opened[1].source, source);
  assert.equal(opened[1].action, 'complete');
});
