'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../model.js');
const R = require('../reminders.js');
const { parse } = require('../assistant.js');
const { openings, recommend, crossing } = require('../scheduling.js');
const day = '2028-03-06'; // Monday
const task = (patch) => M.task({ title: 'Review', when: day, ...patch });

test('capture understands annual, interval and multiple-day repeats', () => {
  assert.deepEqual(parse('Review every other Monday at 9am', day), {
    title: 'Review',
    when: day,
    time: '09:00',
    repeat: 'weekly',
    cycle: { every: 2, days: [1] },
  });
  assert.equal(parse('Budget every year', day).repeat, 'yearly');
  assert.deepEqual(parse('Practice every Monday and Thursday', day).cycle.days, [1, 4]);
  assert.equal(parse('Exercise every 3 days', day).cycle.every, 3);
  assert.equal(parse('Keep every 0 months', day).title, 'Keep every 0 months');
});

test('multi-week schedules preserve selected weekdays and stop after the inclusive end', () => {
  const first = task({ repeat: 'weekly', cycle: { every: 2, days: [1, 3], until: '2028-03-20' } });
  assert.equal(M.nextDate(first, day), '2028-03-08');
  assert.equal(M.nextDate(first, '2028-03-09'), '2028-03-20');
  let state = { version: 1, tasks: [first], projects: [] };
  for (const date of [day, '2028-03-08', '2028-03-20'])
    state = M.validate(M.toggle(state, state.tasks.at(-1).id, date));
  assert.equal(state.tasks.length, 3);
  assert.equal(state.tasks.at(-1).completed, '2028-03-20');
  assert.equal(state.tasks.at(-1).nextId, '');
});

test('completion-relative intervals, late completions, workdays and calendar anchors', () => {
  const next = (repeat, cycle, by, when = day) => M.nextDate(task({ repeat, cycle, when }), by);
  assert.equal(next('daily', { every: 3 }, '2028-03-11'), '2028-03-12');
  assert.equal(next('daily', { every: 3, after: true }, '2028-03-11'), '2028-03-14');
  assert.equal(next('weekdays', { every: 2 }, '2028-03-09'), '2028-03-10');
  assert.equal(next('weekdays', { every: 2 }, '2028-03-11'), '2028-03-14');
  assert.equal(next('monthly', { every: 3 }, '2028-04-21', '2028-01-31'), '2028-04-30');
  assert.equal(next('monthly', { every: 3, after: true }, '2028-04-21', '2028-01-31'), '2028-07-21');
  const leap = task({ when: '2028-02-29', repeat: 'yearly' });
  const ordinary = M.toggle({ tasks: [leap] }, leap.id, leap.when).tasks[1];
  assert.equal(ordinary.when, '2029-02-28');
  assert.equal(M.nextDate(ordinary, '2031-02-28'), '2032-02-29');
});

test('invalid custom repeats cannot enter backups', () => {
  for (const cycle of [
    { every: 0 },
    { every: 100 },
    { days: [7] },
    { days: [1], after: true },
    { until: '2028-02-30' },
  ])
    assert.throws(() => task({ repeat: 'weekly', cycle }));
  assert.throws(() => task({ repeat: 'daily', cycle: { days: [1] } }));
  assert.equal(task({ repeat: 'weekly', when: 'anytime', cycle: { every: 3 } }).cycle, null);
});

test('available slots honor time zones, overnight work, lead times and weekends', () => {
  const tasks = [
    task({ when: '2028-03-05', time: '23:00', estimate: 690, timeZone: 'UTC', reminder: 0 }),
    task({ time: '06:00', estimate: 60, timeZone: 'America/New_York', reminder: 0 }),
    task({ time: '12:00', estimate: 120, timeZone: 'UTC', reminder: 0, completed: day }),
  ];
  const results = openings(tasks, { day, duration: 60, zone: 'UTC' }, Date.parse(day + 'T09:00Z'));
  assert.deepEqual(results[0], { when: day, time: '12:00' });
  const friday = '2028-03-10';
  const busy = openings([], { day: friday, zone: 'UTC', reminder: 30 }, Date.parse(friday + 'T17:10Z'));
  assert.equal(busy[0].when, '2028-03-13');
});

test('a local model can only select a verified opening through the deadline using workload totals', async (t) => {
  const previous = globalThis.LanguageModel;
  t.after(() => {
    if (previous) globalThis.LanguageModel = previous;
    else delete globalThis.LanguageModel;
  });
  let created = 0,
    destroyed = 0,
    input,
    output = '2';
  const model = {
    availability: async () => 'downloadable',
    create: async () => {
      created++;
      return {
        async prompt(text, { responseConstraint }) {
          input = JSON.parse(text);
          assert.deepEqual(responseConstraint, { type: 'integer', minimum: 1, maximum: 2 });
          return output;
        },
        destroy() {
          destroyed++;
        },
      };
    },
  };
  const tasks = [
    task({
      title: 'Private',
      notes: 'Private',
      time: '09:00',
      estimate: 45,
      reminder: 0,
      timeZone: 'UTC',
    }),
    task({ title: 'Personal', id: 'editor', estimate: 90 }),
    task({ title: 'Done', completed: day }),
    task({ title: 'Gone', deleted: day }),
  ];
  const rules = { id: 'editor', day, deadline: '2028-03-07', duration: 60, zone: 'UTC' };
  const pick = (settings = rules, signal = new AbortController().signal) =>
    recommend(tasks, settings, signal, Date.parse(day));
  delete globalThis.LanguageModel;
  assert.equal(await pick(), null);
  globalThis.LanguageModel = model;
  assert.equal(await pick(), null);
  model.availability = async () => 'available';
  assert.equal(await pick({ ...rules, deadline: day }), null);
  assert.equal(created, 0, 'no downloads or ranking a single option');
  assert.deepEqual(await pick(), { when: '2028-03-07', time: '09:00' });
  assert.deepEqual(input, {
    durationMinutes: 60,
    choices: [
      { choice: 1, start: '09:45', taskCount: 1, plannedMinutes: 45, daysUntilDeadline: 1 },
      { choice: 2, start: '09:00', taskCount: 0, plannedMinutes: 0, daysUntilDeadline: 0 },
    ],
  });
  for (output of ['-1', '0', '3', '2.5', '"2"', '<script>', '{"time":"09:00"}'])
    assert.equal(await pick(), null);
  assert.equal(created, destroyed);
  await assert.rejects(pick(rules, AbortSignal.abort()), { name: 'AbortError' });
});

test('arrivals and departures wait for reliable readings and retain the prior side', () => {
  const place = { lat: 0, lng: 0, radius: 100, mode: 'arrive', inside: null };
  const here = { latitude: 0, longitude: 0, accuracy: 10 };
  const away = { ...here, longitude: 0.01 };
  assert.deepEqual(crossing(place, here), { inside: true, fire: true });
  assert.equal(crossing({ ...place, inside: true }, here).fire, false);
  assert.equal(crossing(place, { ...here, accuracy: 500 }).fire, false);
  assert.equal(crossing({ ...place, mode: 'leave' }, away).fire, false);
  assert.equal(crossing({ ...place, inside: true, mode: 'leave' }, away).fire, true);
});

test('notification handoff uses only allowlisted actions and an opaque subscription fingerprint', async () => {
  const source = await R.pushSource('https://example.test/secret');
  assert.match(source, /^p[a-f0-9]{64}$/);
  assert.notEqual(source, await R.pushSource('https://example.test/other'));
  const base = '#remind=task.' + source + '.123.time.';
  assert.deepEqual(R.fromHash(base + 'complete'), {
    id: 'task',
    at: 123,
    kind: 'time',
    action: 'complete',
    source,
  });
  assert.equal(R.fromHash(base + 'delete'), null);
  assert.equal(R.fromHash('#remind=../bad.x.1.time.complete'), null);
});
